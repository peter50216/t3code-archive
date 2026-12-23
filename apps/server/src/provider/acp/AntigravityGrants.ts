import { AntigravityPermission, type ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decodeGrant = Schema.decodeUnknownEffect(Schema.fromJsonString(AntigravityPermission));

export function makeAntigravityGrants(sql: SqlClient.SqlClient) {
  return {
    has: Effect.fn("AntigravityGrants.has")(function* (projectId: ProjectId, permission: string) {
      const rows =
        yield* sql`SELECT 1 FROM antigravity_grants WHERE project_id = ${projectId} AND permission = ${permission}`;
      return rows.length > 0;
    }),
    remember: Effect.fn("AntigravityGrants.remember")((projectId: ProjectId, permission: string) =>
      sql`INSERT INTO antigravity_grants (project_id, permission) VALUES (${projectId}, ${permission})
        ON CONFLICT (project_id, permission) DO NOTHING`.pipe(Effect.asVoid),
    ),
    list: Effect.fn("AntigravityGrants.list")(function* (projectId: ProjectId) {
      const rows = yield* sql<{
        id: string;
        permission: string;
      }>`SELECT id, permission FROM antigravity_grants WHERE project_id = ${projectId} ORDER BY rowid DESC`;
      return yield* Effect.forEach(rows, ({ id, permission }) =>
        decodeGrant(permission).pipe(Effect.map((grant) => ({ ...grant, id }))),
      );
    }),
    revoke: Effect.fn("AntigravityGrants.revoke")(
      (projectId: ProjectId, target: "all" | { readonly id: string }) =>
        (target === "all"
          ? sql`DELETE FROM antigravity_grants WHERE project_id = ${projectId}`
          : sql`DELETE FROM antigravity_grants WHERE project_id = ${projectId} AND id = ${target.id}`
        ).pipe(Effect.asVoid),
    ),
  };
}
