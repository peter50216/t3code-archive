// oxlint-disable effecttsgo/node-builtin-import -- exclusive copy and streaming hashes are filesystem boundaries missing from Effect's API.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import {
  ATTACHMENT_UPLOAD_URL_TTL_MS,
  ATTACHMENT_UPLOAD_CHUNK_BYTES,
  PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
  type AttachmentCreateUploadUrlInput,
  AttachmentUploadSigningKeyError,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "@t3tools/contracts";
import { isSvgAttachment } from "@t3tools/shared/image";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

import {
  attachmentFileExtension,
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
  sweepStalePendingAttachments,
} from "../attachmentStore.ts";
import { attachmentStoragePaths, resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../auth/utils.ts";
import * as AssetSigner from "./AssetSigner.ts";
import * as ServerConfig from "../config.ts";
import { inferImageExtension } from "../imageMime.ts";
import * as DocumentText from "../provider/DocumentText.ts";

export const ATTACHMENT_UPLOAD_ROUTE_PREFIX = "/api/attachments/upload";

const PENDING_ATTACHMENT_SWEEP_INTERVAL_MS = 15 * 60_000;
const lastPendingSweepByDirectory = new Map<string, number>();

const AttachmentUploadClaims = Schema.Struct({
  version: Schema.Literal(1),
  kind: Schema.Literal("attachment-upload"),
  type: Schema.Literals(["image", "file"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("image" as const)),
  ),
  chunked: Schema.optionalKey(Schema.Literal(true)),
  attachmentId: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  expiresAt: Schema.Number,
});
export type AttachmentUploadClaims = typeof AttachmentUploadClaims.Type;

const attachmentUploadClaimsJson = Schema.fromJsonString(AttachmentUploadClaims);
const decodeAttachmentUploadClaims = Schema.decodeUnknownOption(attachmentUploadClaimsJson);
const encodeAttachmentUploadClaims = Schema.encodeSync(attachmentUploadClaimsJson);

function decodeClaims(encodedPayload: string): AttachmentUploadClaims | null {
  try {
    return Option.getOrNull(decodeAttachmentUploadClaims(base64UrlDecodeUtf8(encodedPayload)));
  } catch {
    return null;
  }
}

export const issueAttachmentUploadUrl = Effect.fn("AttachmentUpload.issueUrl")(function* (
  input: AttachmentCreateUploadUrlInput,
) {
  const config = yield* ServerConfig.ServerConfig;
  const nowMs = yield* Clock.currentTimeMillis;
  const previousSweep = lastPendingSweepByDirectory.get(config.attachmentsDir);
  if (
    previousSweep === undefined ||
    nowMs - previousSweep >= PENDING_ATTACHMENT_SWEEP_INTERVAL_MS
  ) {
    lastPendingSweepByDirectory.set(config.attachmentsDir, nowMs);
    const swept = sweepStalePendingAttachments({
      attachmentsDir: config.attachmentsDir,
      nowMs,
    });
    if (swept.deleted > 0) {
      yield* Effect.logInfo("Removed expired attachment uploads.", { deleted: swept.deleted });
    }
  }

  const attachmentType = input.type ?? "image";
  const name =
    attachmentType === "file" && isSvgAttachment(input) && !/\.svg$/i.test(input.name)
      ? `${input.name}.svg`
      : input.name;
  const attachmentId = createPendingAttachmentId(
    attachmentType === "file" ? attachmentFileExtension(name) : undefined,
  );
  const expiresAt = nowMs + ATTACHMENT_UPLOAD_URL_TTL_MS;
  const chunked = input.type === "file" && input.chunked;
  const encodedPayload = base64UrlEncode(
    encodeAttachmentUploadClaims({
      version: 1,
      kind: "attachment-upload",
      type: attachmentType,
      ...(chunked ? { chunked } : {}),
      attachmentId,
      name,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      expiresAt,
    }),
  );

  const signer = yield* AssetSigner.AssetSigner;
  const signature = yield* signer
    .sign(encodedPayload)
    .pipe(Effect.mapError((cause) => new AttachmentUploadSigningKeyError({ cause })));
  if (chunked) yield* startChunkSession(attachmentId, expiresAt);
  return {
    attachmentId,
    relativeUrl: `${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/${encodedPayload}.${signature}`,
    expiresAt,
  };
});

export const validateAttachmentUploadToken = Effect.fn("AttachmentUpload.validateToken")(function* (
  token: string,
) {
  const [encodedPayload, signature, ...extra] = token.split(".");
  if (!encodedPayload || !signature || extra.length > 0) {
    return null;
  }

  const signer = yield* AssetSigner.AssetSigner;
  const verified = yield* signer.verify(encodedPayload, signature).pipe(
    Effect.tapError((cause) =>
      Effect.logError("Failed to load the attachment upload signing key.", { cause }),
    ),
    Effect.orElseSucceed(() => false),
  );
  if (!verified) {
    return null;
  }

  const claims = decodeClaims(encodedPayload);
  if (!claims) return null;
  const expiresAt = claims.chunked
    ? sessions.get(claims.attachmentId)?.expiresAt
    : claims.expiresAt;
  if (expiresAt === undefined || expiresAt <= (yield* Clock.currentTimeMillis)) {
    return null;
  }
  return claims;
});

const LARGE_UPLOAD_FREE_SPACE_RESERVE_BYTES = 1024 * 1024 * 1024;

export const FreeDiskBytes = Context.Reference<(directory: string) => Effect.Effect<number>>(
  "t3/assets/AttachmentUpload/FreeDiskBytes",
  {
    defaultValue: () => (directory) =>
      Effect.promise(() =>
        NodeFSP.statfs(directory).then(
          (disk) => disk.bavail * disk.bsize,
          // A file system that does not report free space must not block uploads.
          () => Number.POSITIVE_INFINITY,
        ),
      ),
  },
);

/** Disk room held for the large uploads in progress, by attachments directory. */
const largeUploadClaimedBytes = new Map<string, number>();
const largeUploadCumulativeClaimedBytes = new Map<string, number>();

/**
 * Holds disk room for a large upload until the scope closes, or gives false when there is none.
 * A send copies the upload into its thread, so a file needs its size twice, plus a reserve.
 * The free space is sampled before the check, so each upload in progress keeps its whole claim.
 * The check and the claim are one synchronous step, so two requests cannot take the same room.
 */
const reserveLargeUploadSpace = (directory: string, sizeBytes: number) => {
  const claimBytes = sizeBytes * 2;
  const claimedBytes = () => largeUploadClaimedBytes.get(directory) ?? 0;
  const cumulativeClaimedBytes = () => largeUploadCumulativeClaimedBytes.get(directory) ?? 0;
  return Effect.acquireRelease(
    Effect.gen(function* () {
      const readFreeDiskBytes = yield* FreeDiskBytes;
      const claimedAtSample = claimedBytes();
      const cumulativeAtSample = cumulativeClaimedBytes();
      const freeBytes = yield* readFreeDiskBytes(directory);
      // An upload active at or reserved during the sample may not show in it, so its claim counts.
      const claimed = claimedAtSample + (cumulativeClaimedBytes() - cumulativeAtSample);
      if (freeBytes < LARGE_UPLOAD_FREE_SPACE_RESERVE_BYTES + claimed + claimBytes) {
        return false;
      }
      largeUploadClaimedBytes.set(directory, claimedBytes() + claimBytes);
      largeUploadCumulativeClaimedBytes.set(directory, cumulativeClaimedBytes() + claimBytes);
      return true;
    }),
    (reserved) =>
      Effect.sync(() => {
        if (reserved) largeUploadClaimedBytes.set(directory, claimedBytes() - claimBytes);
      }),
  );
};

export type StoreAttachmentUploadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number; readonly detail: string };

const publishUpload = Effect.fn("AttachmentUpload.publish")(function* (
  partPath: string,
  finalPath: string,
  receivedBytes: number,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  // Publishing without replacement keeps an upload and its cached text immutable.
  const published = yield* fileSystem.link(partPath, finalPath).pipe(
    Effect.as(true),
    Effect.catch((error) => {
      if (error.reason._tag === "AlreadyExists") return Effect.succeed(false);
      return Effect.tryPromise({
        try: () => NodeFSP.copyFile(partPath, finalPath, NodeFSP.constants.COPYFILE_EXCL),
        catch: (cause) =>
          PlatformError.systemError({
            _tag:
              cause instanceof Error && "code" in cause && cause.code === "EEXIST"
                ? "AlreadyExists"
                : "Unknown",
            module: "FileSystem",
            method: "copyFile",
            pathOrDescriptor: finalPath,
            cause,
          }),
      }).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.succeed(false),
        ),
      );
    }),
  );
  if (!published) {
    if (Number((yield* fileSystem.stat(finalPath)).size) !== receivedBytes) {
      return { ok: false, status: 409, detail: "Attachment already uploaded." };
    }
    const hashes = yield* Effect.forEach([partPath, finalPath], (file) =>
      fileSystem.stream(file).pipe(
        Stream.runFold(
          () => NodeCrypto.createHash("sha256"),
          (hash, chunk) => hash.update(chunk),
        ),
        Effect.map((hash) => hash.digest("hex")),
      ),
    );
    if (hashes[0] !== hashes[1]) {
      return { ok: false, status: 409, detail: "Attachment already uploaded." };
    }
  }
  const documents = yield* DocumentText.DocumentText;
  yield* documents.ensure(finalPath);
  return { ok: true } satisfies StoreAttachmentUploadResult;
});

interface ChunkSession {
  readonly lock: Semaphore.Semaphore;
  readonly scope: Scope.Closeable;
  expiresAt: number;
  offset: number;
  reserved: boolean;
  published: boolean;
  previous?: { offset: number; digest: string };
}

const sessions = new Map<string, ChunkSession>();

const closeSession = (id: string, session: ChunkSession) =>
  Effect.suspend(() => {
    sessions.delete(id);
    return Scope.close(session.scope, Exit.void);
  });

const startChunkSession = Effect.fn("AttachmentUpload.startSession")(function* (
  id: string,
  expiresAt: number,
) {
  const session: ChunkSession = {
    lock: Semaphore.makeUnsafe(1),
    scope: yield* Scope.make(),
    expiresAt,
    offset: 0,
    reserved: false,
    published: false,
  };
  sessions.set(id, session);
  // A request can outlive the WebSocket that minted it. Only idle time counts toward expiry.
  yield* Effect.gen(function* () {
    while (sessions.has(id)) {
      const remaining = session.expiresAt - (yield* Clock.currentTimeMillis);
      if (remaining > 0) yield* Effect.sleep(remaining);
      yield* session.lock.withPermits(1)(
        Effect.gen(function* () {
          if (sessions.has(id) && session.expiresAt <= (yield* Clock.currentTimeMillis)) {
            yield* closeSession(id, session);
          }
        }),
      );
    }
  }).pipe(Effect.forkDetach);
});

const receiveChunk = Effect.fn("AttachmentUpload.receiveChunk")(function* (
  body: HttpServerRequest.HttpServerRequest["stream"],
  partPath: string,
  offset: number,
  expected: number,
  replay: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  // Discard bytes from an interrupted attempt before appending at the committed offset.
  if (!replay && offset > 0) {
    const size = Number((yield* fs.stat(partPath)).size);
    if (size < offset) return null;
    if (size > offset) yield* fs.truncate(partPath, offset);
  }
  let received = 0;
  const hash = NodeCrypto.createHash("sha256");
  const bytes = body.pipe(
    Stream.takeWhile((block) => {
      received += block.byteLength;
      if (received > expected) return false;
      hash.update(block);
      return true;
    }),
  );
  if (replay) yield* Stream.runDrain(bytes);
  else yield* Stream.run(bytes, fs.sink(partPath, { flag: offset === 0 ? "w" : "a" }));
  return received === expected ? hash.digest("hex") : null;
});

export const storeAttachmentChunk = Effect.fn("AttachmentUpload.storeChunk")(function* (
  claims: AttachmentUploadClaims,
  offset: number,
  body: HttpServerRequest.HttpServerRequest["stream"],
) {
  const id = claims.attachmentId;
  const session = sessions.get(id);
  const missing = { ok: false, status: 404, detail: "Upload expired." } as const;
  if (!session || !claims.chunked || claims.type !== "file") return missing;
  if (
    !Number.isSafeInteger(claims.sizeBytes) ||
    claims.sizeBytes < 1 ||
    claims.sizeBytes > PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES
  ) {
    return { ok: false, status: 413, detail: "Invalid upload size." };
  }
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const directory = config.attachmentsDir;
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir: directory,
    relativePath: id + attachmentFileExtension(claims.name),
  });
  if (!finalPath) return missing;
  const partPath = finalPath + ".part";
  return yield* session.lock
    .withPermits(1)(
      Effect.gen(function* () {
        if (!sessions.has(id) || session.expiresAt <= (yield* Clock.currentTimeMillis)) {
          return missing;
        }
        const replay = session.previous?.offset === offset;
        if ((!replay && offset !== session.offset) || offset >= claims.sizeBytes) {
          return { ok: false, status: 409, detail: "Unexpected chunk offset." };
        }
        const expected = Math.min(ATTACHMENT_UPLOAD_CHUNK_BYTES, claims.sizeBytes - offset);
        if (!session.reserved) {
          yield* fs.makeDirectory(directory, { recursive: true });
          if (
            claims.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES &&
            !(yield* reserveLargeUploadSpace(directory, claims.sizeBytes).pipe(
              Scope.provide(session.scope),
            ))
          ) {
            return { ok: false, status: 507, detail: "Not enough disk space for this file." };
          }
          yield* Scope.addFinalizer(
            session.scope,
            fs.remove(partPath, { force: true }).pipe(Effect.ignore),
          );
          session.reserved = true;
        }
        const digest = yield* receiveChunk(body, partPath, offset, expected, replay);
        if (digest === null) {
          return { ok: false, status: 400, detail: "Incorrect chunk size." };
        }
        if (replay && digest !== session.previous?.digest) {
          return { ok: false, status: 409, detail: "Chunk already uploaded." };
        }
        const end = offset + expected;
        // Record the last chunk before publication. A retry must never truncate a published hard link.
        session.previous = { offset, digest };
        session.offset = end;
        if (!session.published && end === claims.sizeBytes) {
          if (Number((yield* fs.stat(partPath)).size) !== end) {
            return { ok: false, status: 400, detail: "Incorrect upload size." };
          }
          const result = yield* publishUpload(partPath, finalPath, end);
          if (!result.ok) return result;
          session.published = true;
          yield* Scope.close(session.scope, Exit.void);
        }
        session.expiresAt = (yield* Clock.currentTimeMillis) + ATTACHMENT_UPLOAD_URL_TTL_MS;
        return { ok: true } as const;
      }),
    )
    .pipe(
      Effect.catch((cause) =>
        Effect.logError("Failed to store attachment chunk.", { id, cause }).pipe(
          Effect.as({ ok: false, status: 500, detail: "Failed to persist upload." } as const),
        ),
      ),
    );
});

export const storeAttachmentUpload = Effect.fn("AttachmentUpload.store")(function* (
  claims: AttachmentUploadClaims,
  body: Uint8Array | HttpServerRequest.HttpServerRequest["stream"],
) {
  if (body instanceof Uint8Array && body.byteLength !== claims.sizeBytes) {
    return {
      ok: false,
      status: 400,
      detail: `Body was ${body.byteLength} bytes, expected ${claims.sizeBytes}.`,
    } satisfies StoreAttachmentUploadResult;
  }

  const config = yield* ServerConfig.ServerConfig;
  const extension =
    claims.type === "file"
      ? attachmentFileExtension(claims.name)
      : inferImageExtension({ mimeType: claims.mimeType, fileName: claims.name });
  const relativePath = `${claims.attachmentId}${extension}`;
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath,
  });
  const random = yield* SecureRandom.SecureRandom;
  const partId = yield* random.uuidV4();
  const partPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${relativePath}.${partId}.part`,
  });
  if (!finalPath || !partPath) {
    return { ok: false, status: 500, detail: "Failed to resolve attachment path." };
  }

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let receivedBytes = 0;
  const bodyStream = body instanceof Uint8Array ? Stream.make(body) : body;
  return yield* Effect.gen(function* () {
    const directory = path.dirname(finalPath);
    // Made first, so a new attachments directory still gets its free space checked.
    yield* fileSystem.makeDirectory(directory, { recursive: true });
    if (
      claims.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES &&
      !(yield* reserveLargeUploadSpace(directory, claims.sizeBytes))
    ) {
      return {
        ok: false,
        status: 507,
        detail: "Not enough disk space for this file.",
      } satisfies StoreAttachmentUploadResult;
    }
    yield* Stream.run(
      bodyStream.pipe(
        Stream.takeWhile((chunk) => {
          receivedBytes += chunk.byteLength;
          return receivedBytes <= claims.sizeBytes;
        }),
      ),
      fileSystem.sink(partPath),
    );
    if (receivedBytes !== claims.sizeBytes) {
      return {
        ok: false,
        status: 400,
        detail: `Body was ${receivedBytes} bytes, expected ${claims.sizeBytes}.`,
      } satisfies StoreAttachmentUploadResult;
    }
    return yield* publishUpload(partPath, finalPath, receivedBytes);
  }).pipe(
    Effect.scoped,
    Effect.catch((cause) =>
      Effect.logError("Failed to persist attachment upload.", {
        attachmentId: claims.attachmentId,
        cause,
      }).pipe(
        Effect.as({
          ok: false,
          status: 500,
          detail: "Failed to persist upload.",
        } satisfies StoreAttachmentUploadResult),
      ),
    ),
    Effect.ensuring(
      fileSystem.remove(partPath, { force: true }).pipe(Effect.orElseSucceed(() => undefined)),
    ),
  );
});

export const deletePendingAttachment = Effect.fn("AttachmentUpload.deletePending")(function* (
  attachmentId: string,
) {
  if (parseThreadSegmentFromAttachmentId(attachmentId) !== PENDING_ATTACHMENT_THREAD_SEGMENT) {
    return;
  }

  const config = yield* ServerConfig.ServerConfig;
  const session = sessions.get(attachmentId);
  if (session) yield* session.lock.withPermits(1)(closeSession(attachmentId, session));
  const attachmentPath = resolveAttachmentPathById({
    attachmentsDir: config.attachmentsDir,
    attachmentId,
  });
  if (!attachmentPath) {
    return;
  }

  const fileSystem = yield* FileSystem.FileSystem;
  yield* Effect.forEach(
    attachmentStoragePaths(attachmentPath),
    (path) => fileSystem.remove(path, { force: true }).pipe(Effect.ignore),
    { discard: true },
  );
});
