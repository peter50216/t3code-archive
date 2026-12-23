// oxlint-disable effecttsgo/node-builtin-import -- a directory junction needs no privilege on Windows.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CHIEF_PROJECT_ID,
  MessageId,
  CommandId,
  EnvironmentId,
  EventId,
  ProjectId,
  ProjectMemory,
  type ProjectMemoryMutation,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  type RuntimeMode,
  type ServerProvider,
  type StaffProjectScope,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ProviderAdapterRegistry from "../../../orchestration-v2/ProviderAdapterRegistry.ts";
import { CodexProviderCapabilities } from "../../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import {
  OrchestratorV2,
  OrchestratorRuntimeModeAboveCeilingError,
} from "../../../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../../../orchestration-v2/ProjectStore.ts";
import * as ThreadImportService from "../../../orchestration-v2/ThreadImportService.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import { ensureChief, migrateProjectChats, openStaff } from "../../../project/Coordinators.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as DocumentText from "../../../provider/DocumentText.ts";
import * as ProviderRegistryMock from "../../../provider/testUtils/providerRegistryMock.ts";
import * as JjProcess from "../../../vcs/JjProcess.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { idleThreadProjection, liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as ProjectHandlers from "./handlers.ts";
import { ProjectToolkit } from "./tools.ts";

const readProjectMemory = Schema.decodeUnknownEffect(
  Schema.Struct({ projectMemory: ProjectMemory }),
);
const isProjectUpdate = Schema.is(ProjectToolkit.tools.t3_project_update.parametersSchema);
const environmentId = EnvironmentId.make("environment");

const clientLaunchHarness = (input: {
  readonly seededProjectId?: ProjectId;
  readonly runtimeModeCeiling: RuntimeMode | "read-only";
  readonly projectChatPrimaryModel?: ModelSelection;
  readonly pullRequests?: boolean;
  readonly linked?: boolean;
  readonly defaultRuntimeMode?: RuntimeMode;
  readonly defaultThreadEnvMode?: "local" | "worktree";
  readonly fallbackModel?: ModelSelection;
  readonly providers?: readonly ServerProvider[];
  /** Where Settings saves a project's model; the legacy project field stays null. */
  readonly overrideModel?: ModelSelection;
  readonly staffScope?: StaffProjectScope;
  readonly defaultAutoPull?: boolean;
  readonly launched: Array<ThreadLaunch.ThreadLaunchInput>;
  readonly workspaceRoot?: string;
  readonly checkWorktreeBase?: ThreadLaunch.ThreadLaunchService["Service"]["checkWorktreeBase"];
  readonly hostedAppUrl?: string;
  /** The orchestrator refuses the new thread's mode, as under a managed ceiling. */
  readonly refusedByCeiling?: true;
  /** A thread making the call, instead of a client. */
  readonly callerThread?: OrchestrationV2ThreadShell;
  readonly isScratchProject?: (projectId: ProjectId) => boolean;
  readonly onDeleteProject?: (projectId: ProjectId) => void;
  readonly importThread?: ThreadImportService.ThreadImportService["Service"]["importThread"];
}) => {
  const projectId = input.seededProjectId ?? ProjectId.make("project:client-target");
  const modelSelection = {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus",
  };
  const projectDefaultModel = input.overrideModel === undefined ? modelSelection : null;
  const workspaceRoot = input.workspaceRoot ?? "/projects/client-target";

  const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "t3-client-launch-",
    name: "mcp-project-handlers",
    ...(input.projectChatPrimaryModel && {
      adapterRegistry: ProviderAdapterRegistry.layerSingle(
        McpToolkitSupport.makeScriptedProviderAdapter({
          instanceId: input.projectChatPrimaryModel.instanceId,
          driver: ProviderDriverKind.make("codex"),
          model: input.projectChatPrimaryModel.model,
          cwd: workspaceRoot,
          capabilities: CodexProviderCapabilities,
          turns: [],
        }),
      ),
    }),
    environmentDescriptor: {
      environmentId,
      label: "Test",
      platform: { os: "linux", arch: "x64" },
      serverVersion: "0.0.0",
      capabilities: { repositoryIdentity: false },
    },
    settings: {
      projectChatPrimaryModel: input.projectChatPrimaryModel ?? null,
      fallbackModelSelection: input.fallbackModel ?? null,
      ...(input.defaultAutoPull === undefined ? {} : { defaultAutoPull: input.defaultAutoPull }),
      ...(input.defaultRuntimeMode === undefined
        ? {}
        : { defaultRuntimeMode: input.defaultRuntimeMode }),
      ...(input.defaultThreadEnvMode === undefined
        ? {}
        : { defaultThreadEnvMode: input.defaultThreadEnvMode }),
      ...(input.staffScope &&
        input.callerThread && {
          projectSettingsFolded: true,
          projectSettingsOverrides: {
            [input.callerThread.projectId]: input.staffScope,
          },
        }),
      ...(input.overrideModel === undefined
        ? {}
        : {
            projectSettingsFolded: true,
            projectSettingsOverrides: {
              [projectId]: { defaultModelSelection: input.overrideModel },
            },
          }),
    },
  });
  const layerSeed = Layer.effectDiscard(
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.ProjectStoreV2;
      yield* projectStore.apply({
        sequence: 1,
        eventId: EventId.make("seed:project:client-target"),
        aggregateKind: "project",
        aggregateId: projectId,
        occurredAt: "2026-01-01T00:00:00.000Z",
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId,
          title: "client-target",
          workspaceRoot,
          defaultModelSelection: projectDefaultModel,
          scripts: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      });
    }),
  );
  const layerSupport = layerSeed.pipe(Layer.provideMerge(layerBase));

  const layerWrappedThreads = Layer.effect(
    ThreadManagement.ThreadManagementService,
    Effect.map(ThreadManagement.ThreadManagementService, (real) =>
      ThreadManagement.ThreadManagementService.of({
        ...real,
        // A thread exists once a launch started it.
        getThreadShell: (threadId) => {
          if (threadId === input.callerThread?.id) return Effect.succeed(input.callerThread);
          const launch = input.launched.find((candidate) => candidate.threadId === threadId);
          return Effect.succeed(
            launch === undefined
              ? null
              : {
                  ...liveThreadShell(launch.threadId!),
                  projectId: launch.projectId,
                  modelSelection: launch.modelSelection ?? modelSelection,
                  deletedAt: null,
                },
          );
        },
      }),
    ),
  ).pipe(Layer.provide(layerSupport));

  const layerWrappedLaunch = Layer.effect(
    ThreadLaunch.ThreadLaunchService,
    Effect.map(ThreadLaunch.ThreadLaunchService, (real) =>
      ThreadLaunch.ThreadLaunchService.of({
        ...real,
        checkWorktreeBase: input.checkWorktreeBase ?? (() => Effect.void),
        launch: (launch) => {
          input.launched.push(launch);
          if (input.refusedByCeiling) {
            return Effect.fail(
              new ThreadLaunch.ThreadLaunchError({
                operation: "create-thread",
                commandId: launch.commandId,
                projectId: launch.projectId,
                cause: new OrchestratorRuntimeModeAboveCeilingError({
                  commandId: launch.commandId,
                  threadId: launch.threadId ?? ThreadId.make("thread:refused"),
                  refused: "mode",
                  runtimeMode: launch.runtimeMode,
                  maxRuntimeMode: "approval-required",
                  organization: "Example Corp",
                }),
              }),
            );
          }
          const launchedThreadId = launch.threadId ?? ThreadId.make("thread:launched");
          return Effect.succeed({
            threadId: launchedThreadId,
            projection: idleThreadProjection({
              ...liveThreadShell(launchedThreadId, {
                runtimeMode: launch.runtimeMode,
                interactionMode: launch.interactionMode,
              }),
              projectId: launch.projectId,
              title: launch.title,
              modelSelection: launch.modelSelection ?? modelSelection,
            }),
            resumed: false,
          });
        },
      }),
    ),
  ).pipe(Layer.provide(layerSupport));

  const layerWrappedProjects = Layer.effect(
    Project.ProjectService,
    Effect.map(Project.ProjectService, (real) =>
      Project.ProjectService.of({
        ...real,
        workspaceScanDirectory: Effect.succeed,
        ...(input.onDeleteProject === undefined
          ? {}
          : {
              delete: (deleteInput) =>
                Effect.sync(() => {
                  input.onDeleteProject!(deleteInput.projectId);
                }).pipe(Effect.andThen(real.delete(deleteInput))),
            }),
      }),
    ),
  ).pipe(Layer.provide(layerSupport));

  const layerWrappedManagedFolders = Layer.effect(
    ManagedProjectFolders.ManagedProjectFolders,
    Effect.map(ManagedProjectFolders.ManagedProjectFolders, (real) =>
      ManagedProjectFolders.ManagedProjectFolders.of({
        ...real,
        namedProjectsRoot: "/projects",
        isScratchProject: (id) => Effect.succeed(input.isScratchProject?.(id) ?? false),
      }),
    ),
  ).pipe(Layer.provide(layerSupport));

  const layerWrappedImport =
    input.importThread === undefined
      ? Layer.empty
      : Layer.effect(
          ThreadImportService.ThreadImportService,
          Effect.map(ThreadImportService.ThreadImportService, (real) =>
            ThreadImportService.ThreadImportService.of({
              ...real,
              importThread: input.importThread!,
            }),
          ),
        ).pipe(Layer.provide(layerSupport));

  const layerDependencies = Layer.mergeAll(
    layerSupport,
    ProviderRegistryMock.layer(input.providers ?? []),
    layerWrappedThreads,
    layerWrappedLaunch,
    layerWrappedProjects,
    layerWrappedManagedFolders,
    layerWrappedImport,
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId,
      requestNamespace: "client:session-1",
      thread:
        input.callerThread === undefined
          ? undefined
          : {
              threadId: input.callerThread.id,
              providerSessionId: "provider-session-caller",
              providerInstanceId: input.callerThread.modelSelection.instanceId,
            },
      client:
        input.callerThread === undefined
          ? {
              sessionId: "session-1",
              label: "Claude Code",
              access: input.runtimeModeCeiling,
              ...(input.linked ? { linked: true } : {}),
              hostedAppUrl: input.hostedAppUrl,
            }
          : undefined,
      issuedAt: 0,
      capabilities: new Set([
        "orchestration" as const,
        ...(input.pullRequests ? ["pull-requests" as const] : []),
      ]),
    }),
    DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer)),
  );

  return Effect.gen(function* () {
    const built = yield* Layer.build(
      McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(
        Layer.provideMerge(layerDependencies),
      ),
    );
    const toolkit = yield* ProjectToolkit.pipe(Effect.provideContext(built));
    const call = <Name extends keyof typeof ProjectToolkit.tools>(
      name: Name,
      params: Parameters<typeof toolkit.handle<Name>>[1],
    ) =>
      toolkit
        .handle(name, params)
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provideContext(built));
    return { projectId, modelSelection, built, call };
  });
};

it.effect(
  "a client launches with the project's default model and mode, capped at its ceiling",
  () =>
    Effect.gen(function* () {
      const launchWith = Effect.fn("test.launchWith")(function* (
        runtimeModeCeiling: RuntimeMode,
        defaultRuntimeMode: RuntimeMode,
        params: {
          readonly title: string;
          readonly generateTitle?: boolean;
          readonly message?: string;
          readonly outputSchema?: { readonly type: "object" };
          readonly runtimeMode?: RuntimeMode;
          readonly targeted?: false;
          readonly overrideModel?: ModelSelection;
          readonly staffScope?: StaffProjectScope;
          readonly hostedAppUrl?: string;
          readonly refusedByCeiling?: true;
        },
      ) {
        const { targeted, overrideModel, hostedAppUrl, refusedByCeiling, ...input } = params;
        const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const { projectId, modelSelection, call } = yield* clientLaunchHarness({
              runtimeModeCeiling,
              defaultRuntimeMode,
              launched,
              ...(overrideModel === undefined ? {} : { overrideModel }),
              ...(hostedAppUrl === undefined ? {} : { hostedAppUrl }),
              ...(refusedByCeiling === undefined ? {} : { refusedByCeiling }),
            });
            const result = yield* call(
              "t3_thread_launch",
              targeted === false ? input : { ...input, projectId },
            );
            return { result: result.at(-1)?.result, launched, projectId, modelSelection };
          }),
        );
      });

      const belowCeiling = yield* launchWith("full-access", "approval-required", {
        title: "Fix",
        message: "Fix the bug",
      });
      expect(belowCeiling.result).toMatchObject({
        projectId: belowCeiling.projectId,
        modelSelection: belowCeiling.modelSelection,
        link: `[Fix](t3-thread://v2/environment/${belowCeiling.launched[0]?.threadId})`,
      });
      expect(belowCeiling.launched[0]?.runtimeMode).toBe("approval-required");
      expect(belowCeiling.launched[0]?.initialMessage?.senderThreadId).toBeUndefined();
      expect(belowCeiling.launched[0]?.generateTitle).toBeUndefined();
      expect(belowCeiling.launched[0]?.titleRenamed).toBe(true);

      const titled = yield* launchWith("full-access", "full-access", {
        title: "Fix",
        generateTitle: true,
        message: "Fix the bug",
      });
      expect(titled.launched[0]).toMatchObject({ title: "Fix", generateTitle: true });
      expect(titled.launched[0]?.titleRenamed).toBeUndefined();

      for (const message of [undefined, "", " \n "]) {
        const idleTitled = yield* launchWith("full-access", "full-access", {
          title: "Fix",
          generateTitle: true,
          ...(message === undefined ? {} : { message }),
        });
        expect(idleTitled.result).toMatchObject({ code: "invalid_request" });
        expect(idleTitled.launched).toHaveLength(0);
      }

      // Clients that fill every optional field send a blank `message`: the thread starts idle.
      for (const message of ["", " \n "]) {
        const idle = yield* launchWith("full-access", "full-access", { title: "Fix", message });
        expect(idle.launched).toHaveLength(1);
        expect(idle.launched[0]?.initialMessage).toBeUndefined();
        const schemaWithoutAsk = yield* launchWith("full-access", "full-access", {
          title: "Fix",
          message,
          outputSchema: { type: "object" },
        });
        expect(schemaWithoutAsk.result).toMatchObject({ code: "invalid_request" });
        expect(schemaWithoutAsk.launched).toHaveLength(0);
      }

      const aboveCeiling = yield* launchWith("auto-accept-edits", "full-access", {
        title: "Fix",
        hostedAppUrl: "https://t3.example.com",
      });
      expect(aboveCeiling.launched[0]?.runtimeMode).toBe("auto-accept-edits");
      expect(aboveCeiling.result).toMatchObject({
        link: `https://t3.example.com/threads/environment/${encodeURIComponent(aboveCeiling.launched[0]?.threadId ?? "")}`,
      });

      const requested = yield* launchWith("full-access", "approval-required", {
        title: "Fix",
        runtimeMode: "auto",
      });
      expect(requested.launched[0]?.runtimeMode).toBe("auto");

      const escalated = yield* launchWith("auto-accept-edits", "auto-accept-edits", {
        title: "Fix",
        runtimeMode: "full-access",
      });
      expect(escalated.result).toMatchObject({ code: "runtime_mode_escalation_denied" });
      expect(escalated.launched).toHaveLength(0);

      const untargeted = yield* launchWith("full-access", "full-access", {
        title: "Fix",
        targeted: false,
      });
      expect(untargeted.result).toMatchObject({ code: "target_required" });

      const overrideModel = {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-settings",
      };
      const fromSettings = yield* launchWith("full-access", "full-access", {
        title: "Fix",
        overrideModel,
      });
      expect(fromSettings.launched[0]?.modelSelection).toEqual(overrideModel);

      // An administrator's ceiling the orchestrator enforces is named, not reported as unavailable.
      const managed = yield* launchWith("full-access", "full-access", {
        title: "Fix",
        refusedByCeiling: true,
      });
      expect(managed.result).toMatchObject({
        code: "invalid_request",
        message: "Example Corp limits threads to Supervised.",
      });
    }),
);

it.effect("a launch steps an inherited mode down to the provider's, and refuses one it lacks", () =>
  Effect.scoped(
    Effect.gen(function* () {
      // Pi offers no Auto; a mode a provider lacks would run as Supervised.
      const pi = ProviderInstanceId.make("pi");
      const launchPi = Effect.fn("test.launchPi")(function* (runtimeMode?: RuntimeMode) {
        const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
        const { projectId, call } = yield* clientLaunchHarness({
          runtimeModeCeiling: "auto",
          launched,
          providers: [
            {
              instanceId: pi,
              driver: ProviderDriverKind.make("pi"),
              enabled: true,
              installed: true,
              status: "ready",
              version: null,
              auth: { status: "authenticated" },
              checkedAt: "2026-01-01T00:00:00Z",
              models: [],
              slashCommands: [],
              skills: [],
              supportedRuntimeModes: ["approval-required", "auto-accept-edits", "full-access"],
            },
          ],
        });
        const result = yield* call("t3_thread_launch", {
          projectId,
          title: "Fix",
          modelSelection: { instanceId: pi, model: "pi-model" },
          ...(runtimeMode === undefined ? {} : { runtimeMode }),
        });
        return { result: result.at(-1)?.result, launched };
      });

      const inherited = yield* launchPi();
      expect(inherited.launched[0]?.runtimeMode).toBe("auto-accept-edits");

      const requested = yield* launchPi("auto");
      expect(requested.result).toMatchObject({ code: "invalid_request" });
      expect(requested.launched).toHaveLength(0);

      const offered = yield* launchPi("approval-required");
      expect(offered.launched[0]?.runtimeMode).toBe("approval-required");
    }),
  ),
);

it.effect("launches a review only with PR access and a recognized URL", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const url = "https://github.com/Acme/App/pull/42";
      for (const pullRequests of [false, true]) {
        const { projectId, modelSelection, call } = yield* clientLaunchHarness({
          runtimeModeCeiling: "full-access",
          launched,
          pullRequests,
        });
        const launch = (reviewPullRequest: string) =>
          call("t3_thread_launch", {
            projectId,
            modelSelection,
            title: "Review",
            reviewPullRequest,
          });
        if (!pullRequests) {
          expect((yield* launch(url)).at(-1)?.result).toMatchObject({ code: "capability_denied" });
          continue;
        }
        expect(
          (yield* launch("https://github.com/Acme/App/issues/42")).at(-1)?.result,
        ).toMatchObject({ code: "invalid_request" });
        expect(launched).toHaveLength(0);
        yield* launch(url);
        expect(launched[0]?.reviewPullRequest).toEqual({
          host: "github.com",
          repository: "acme/app",
          number: 42,
          url,
        });
      }
    }),
  ),
);

it.effect("a worker launched by a thread starts with that thread's tool overrides", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const toolOverrides = { mcpServers: { github: true }, skills: { "grill-me": false } };
      const { projectId, modelSelection, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "full-access",
        launched,
        callerThread: {
          ...liveThreadShell(ThreadId.make("thread:bot"), {
            runtimeMode: "full-access",
            interactionMode: "default",
            activeRunId: RunId.make("run:bot"),
          }),
          projectId: ProjectId.make("project:client-target"),
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-opus",
          },
          toolOverrides,
        },
      });
      yield* call("t3_thread_launch", { projectId, title: "Worker", modelSelection });

      expect(launched[0]?.toolOverrides).toEqual(toolOverrides);
    }),
  ),
);

it.effect("a launch with a model its provider does not advertise creates no thread", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const providers: ServerProvider[] = ["claudeAgent", "codex"].map((driver) => ({
        instanceId: ProviderInstanceId.make(driver),
        driver: ProviderDriverKind.make(driver),
        enabled: true,
        installed: true,
        status: "ready",
        version: null,
        auth: { status: "authenticated" },
        checkedAt: "2026-01-01T00:00:00Z",
        models: [
          driver === "claudeAgent"
            ? {
                slug: "claude-opus",
                name: "Opus",
                aliases: ["opus"],
                isCustom: false,
                capabilities: null,
              }
            : { slug: "gpt-5.4", name: "GPT", isCustom: false, capabilities: null },
        ],
        slashCommands: [],
        skills: [],
        // The project folder's own provider config adds a model the machine catalog lacks.
        workspaceSnapshots:
          driver === "codex"
            ? [
                {
                  cwd: "/projects/client-target",
                  checkedAt: "2026-01-01T00:00:00Z",
                  slashCommands: [],
                  skills: [],
                  models: [
                    { slug: "gpt-5.4", name: "GPT", isCustom: false, capabilities: null },
                    { slug: "folder-local", name: "Local", isCustom: false, capabilities: null },
                  ],
                },
              ]
            : [],
      }));
      const { projectId, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched,
        providers,
      });
      const launchWith = (instanceId: string, model: string) =>
        call("t3_thread_launch", {
          title: "Fix",
          projectId,
          modelSelection: { instanceId: ProviderInstanceId.make(instanceId), model },
        }).pipe(Effect.map((result) => result.at(-1)?.result));

      for (const [instanceId, model] of [
        ["claudeAgent", "claude-unadvertised"],
        ["codex", "opus"],
      ] as const) {
        expect(yield* launchWith(instanceId, model)).toMatchObject({
          code: "model_unavailable",
          message: expect.stringContaining(
            `Model ${model} is not advertised by provider ${instanceId}. Advertised models: `,
          ),
        });
      }
      expect(launched).toHaveLength(0);

      expect(yield* launchWith("claudeAgent", "Opus")).toMatchObject({
        modelSelection: { instanceId: "claudeAgent", model: "Opus" },
      });
      expect(yield* launchWith("codex", "folder-local")).toMatchObject({
        modelSelection: { instanceId: "codex", model: "folder-local" },
      });
      expect(launched).toHaveLength(2);
    }),
  ),
);

it.effect("only a full-access client may pick the agent's own mode at launch", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const agent = ProviderInstanceId.make("acp-agent");
      const launchAs = (runtimeModeCeiling: "approval-required" | "full-access") =>
        Effect.gen(function* () {
          const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
          const { projectId, call } = yield* clientLaunchHarness({
            runtimeModeCeiling,
            launched,
            providers: [
              {
                instanceId: agent,
                driver: ProviderDriverKind.make("acpRegistry"),
                enabled: true,
                installed: true,
                status: "ready",
                version: null,
                auth: { status: "authenticated" },
                checkedAt: "2026-01-01T00:00:00Z",
                models: [
                  {
                    slug: "default",
                    name: "Default",
                    isCustom: false,
                    capabilities: {
                      optionDescriptors: [
                        {
                          id: "_t3/session-mode",
                          label: "Mode",
                          type: "select",
                          options: [
                            { id: "default", label: "Default" },
                            { id: "yolo", label: "YOLO" },
                          ],
                          currentValue: "default",
                        },
                      ],
                    },
                  },
                ],
                slashCommands: [],
                skills: [],
              },
            ],
          });
          const result = yield* call("t3_thread_launch", {
            projectId,
            title: "Fix",
            message: "Fix the bug",
            modelSelection: {
              instanceId: agent,
              model: "default",
              options: [{ id: "_t3/session-mode", value: "yolo" }],
            },
          }).pipe(Effect.map((collected) => collected.at(-1)?.result));
          return { result, launched };
        });

      const supervised = yield* launchAs("approval-required");
      expect(supervised.result).toMatchObject({ code: "runtime_mode_escalation_denied" });
      expect(supervised.launched).toHaveLength(0);

      const fullAccess = yield* launchAs("full-access");
      expect(fullAccess.launched.map((launch) => launch.modelSelection.options)).toEqual([
        [{ id: "_t3/session-mode", value: "yolo" }],
      ]);
    }),
  ),
);

it.effect("a launch retried with the same clientRequestId replays the first one", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const { projectId, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched,
      });
      const launch = (clientRequestId: string | undefined) =>
        call("t3_thread_launch", {
          title: "Fix",
          projectId,
          message: "Fix the bug",
          ...(clientRequestId === undefined ? {} : { clientRequestId }),
        });

      yield* launch("fix-1");
      yield* launch("fix-1");
      yield* launch("fix-2");
      yield* launch(undefined);
      yield* launch(undefined);
      const ids = launched.map((input) => [input.commandId, input.threadId]);
      // The same key sends the same command and thread ids, which the launch
      // service replays instead of starting a second thread.
      expect(ids[0]).toEqual(ids[1]);
      expect(ids[0]?.[0]).toMatch(/^mcp:launch:[0-9a-f]{64}$/);
      expect(ids[2]).not.toEqual(ids[0]);
      // Without a key every launch is new.
      expect(ids[3]).not.toEqual(ids[4]);
    }),
  ),
);

const installedJj = JjProcess.parseJjVersion(
  NodeChildProcess.spawnSync("jj", ["--version"], { encoding: "utf8" }).stdout ?? "",
);
it.live.skipIf(!installedJj || !JjProcess.isSupportedJjVersion(installedJj, [0, 47]))(
  "a launch accepts a registered jj workspace without a Git link and rejects a copied workspace",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repo = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "t3-launch-jj-" }),
      );
      const workspace = path.join(repo, ".workspaces", "daily");
      const copy = path.join(repo, ".workspaces", "copy");
      const colocated = path.join(repo, ".workspaces", "colocated");
      const jj = (...args: string[]) =>
        NodeChildProcess.execFileSync("jj", args, {
          cwd: repo,
          stdio: "pipe",
          env: { ...process.env, JJ_USER: "t", JJ_EMAIL: "t@t" },
        });
      jj("git", "init", "--colocate");
      yield* fs.makeDirectory(path.dirname(workspace));
      jj("workspace", "add", "--colocate", colocated);
      jj("workspace", "add", "--no-colocate", workspace);
      yield* fs.copy(workspace, copy);
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const { projectId, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched,
        workspaceRoot: repo,
      });
      const launch = (worktreePath: string) =>
        call("t3_thread_launch", {
          title: "Daily",
          projectId,
          workspaceStrategy: { type: "existing_worktree", worktreePath },
        });
      expect((yield* launch(colocated)).at(-1)?.result).toMatchObject({ projectId });
      expect((yield* launch(workspace)).at(-1)?.result).toMatchObject({ projectId });
      expect((yield* launch(copy)).at(-1)?.result).toMatchObject({ code: "invalid_request" });
      yield* fs.writeFileString(path.join(workspace, ".jj", "repo"), copy);
      expect((yield* launch(workspace)).at(-1)?.result).toMatchObject({ code: "invalid_request" });
      expect(launched.map((entry) => entry.workspaceStrategy)).toEqual([
        { type: "existing_worktree", worktreePath: colocated },
        { type: "existing_worktree", worktreePath: workspace },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a launch binds only an existing checkout that is one of the project's worktrees", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // Git registers resolved paths, and a launch keeps the registered one.
    const root = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-launch-worktree-" }),
    );
    const repo = path.join(root, "repo");
    const worktree = path.join(root, "feature");
    const outside = path.join(root, "outside");
    const alias = path.join(root, "alias");
    yield* fileSystem.makeDirectory(repo);
    yield* fileSystem.makeDirectory(outside);

    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const { projectId, modelSelection, built, call } = yield* clientLaunchHarness({
      runtimeModeCeiling: "auto",
      launched,
      workspaceRoot: repo,
      linked: true,
      importThread: (input) => {
        expect(input.worktreePath).toBe(worktree);
        return Effect.succeed({
          threadId: ThreadId.make("thread:import:test"),
          projectId: input.projectId,
          created: true,
          runId: null,
        });
      },
    });
    const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provideContext(built));
    for (const args of [
      ["init", "-b", "main"],
      ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
      ["worktree", "add", "-b", "feature", worktree],
    ]) {
      yield* git.execute({ operation: "test.setupRepo", cwd: repo, args });
    }
    const launchInto = (worktreePath: string, clientRequestId?: string) =>
      call("t3_thread_launch", {
        title: "Fix",
        projectId,
        ...(clientRequestId === undefined ? {} : { clientRequestId }),
        workspaceStrategy: { type: "existing_worktree", worktreePath },
      });

    expect((yield* launchInto(worktree, "existing-checkout")).at(-1)?.result).toMatchObject({
      projectId,
    });
    expect((yield* launchInto(outside, "existing-checkout")).at(-1)?.result).toMatchObject({
      code: "invalid_request",
    });
    expect((yield* launchInto(repo)).at(-1)?.result).toMatchObject({ projectId });
    for (const elsewhere of [outside, path.join(worktree, "..", "outside"), "/"]) {
      expect((yield* launchInto(elsewhere)).at(-1)?.result).toMatchObject({
        code: "invalid_request",
      });
    }
    // The thread keeps the registered worktree path when launched through a link to it.
    yield* Effect.promise(() => NodeFSP.symlink(worktree, alias, "junction"));
    expect((yield* launchInto(alias)).at(-1)?.result).toMatchObject({ projectId });
    expect(launched.map((launch) => launch.workspaceStrategy)).toEqual([
      { type: "existing_worktree", worktreePath: worktree },
      { type: "existing_worktree", worktreePath: repo },
      { type: "existing_worktree", worktreePath: worktree },
    ]);

    const imported = yield* call("t3_thread_import", {
      source: {
        environmentId: EnvironmentId.make("elsewhere"),
        threadId: ThreadId.make("thread-there"),
        handoffId: "handoff-alias",
      },
      projectId,
      title: "Moved",
      modelSelection,
      messages: [],
      worktreePath: alias,
    });
    expect(imported.at(-1)?.result).toMatchObject({ projectId, created: true });

    yield* fileSystem.remove(worktree, { recursive: true });
    yield* fileSystem.makeDirectory(worktree);
    expect((yield* launchInto(worktree)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a launch into a new worktree creates nothing when its base ref has no commit", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const { projectId, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched,
        checkWorktreeBase: ({ projectId, workspaceStrategy }) =>
          workspaceStrategy.type !== "worktree"
            ? Effect.void
            : workspaceStrategy.baseRef === "t3/renamed"
              ? Effect.fail(
                  new ThreadLaunch.ThreadLaunchBaseRefError({
                    projectId,
                    projectTitle: "Client target",
                    workspaceRoot: "/projects/client-target",
                    baseRef: workspaceStrategy.baseRef,
                  }),
                )
              : workspaceStrategy.branch === "feature/taken"
                ? Effect.fail(
                    new ThreadLaunch.ThreadLaunchBranchExistsError({
                      projectId,
                      projectTitle: "Client target",
                      branch: workspaceStrategy.branch,
                    }),
                  )
                : Effect.void,
      });
      const launchFrom = (baseRef: string, branch?: string) =>
        call("t3_thread_launch", {
          title: "Fix",
          projectId,
          workspaceStrategy: {
            type: "worktree",
            baseRef,
            ...(branch === undefined ? {} : { branch }),
            startFromOrigin: false,
          },
        });

      const refused = (yield* launchFrom("t3/renamed")).at(-1)?.result;
      expect(refused).toMatchObject({
        code: "invalid_request",
        message: expect.stringContaining(
          'Base ref "t3/renamed" does not resolve to a commit in project "Client target" (/projects/client-target). No thread was created. Pass a branch, tag, or commit that exists there',
        ),
      });
      expect((yield* launchFrom("main", "feature/taken")).at(-1)?.result).toMatchObject({
        code: "invalid_request",
        message:
          'Branch "feature/taken" already exists in project "Client target". No thread was created. Pass a branch name that does not exist yet, or omit branch to get a generated name.',
      });
      expect(launched).toHaveLength(0);

      expect((yield* launchFrom("main")).at(-1)?.result).toMatchObject({ projectId });
      expect(launched).toHaveLength(1);
    }),
  ),
);

it.effect("a launch that omits its workspace follows the new-threads-in-a-worktree default", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    for (const source of ["setting", "t3.json"] as const) {
      const repo = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-launch-env-mode-" });
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const { projectId, built, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched,
        workspaceRoot: repo,
        ...(source === "setting" ? { defaultThreadEnvMode: "worktree" as const } : {}),
      });
      const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provideContext(built));
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
      ]) {
        yield* git.execute({ operation: "test.setupRepo", cwd: repo, args });
      }
      if (source === "t3.json")
        yield* fileSystem.writeFileString(
          `${repo}/t3.json`,
          JSON.stringify({ defaultThreadEnvMode: "worktree" }),
        );
      for (const workspaceStrategy of [undefined, { type: "root" as const }]) {
        yield* call("t3_thread_launch", {
          title: "Fix",
          projectId,
          ...(workspaceStrategy === undefined ? {} : { workspaceStrategy }),
        });
      }

      expect(
        launched.map((launch) => launch.workspaceStrategy.type),
        source,
      ).toEqual(["worktree", "root"]);
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a defaulted worktree launch stays shared only when Git says HEAD has no commit", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const commitArgs = ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty"];
    for (const [checkout, expected] of [
      ["not a repository", "root"],
      ["no commit yet", "root"],
      ["branch tip object missing", "worktree"],
      ["git refuses the repository", "refused"],
    ] as const) {
      const repo = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-launch-head-" });
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const { projectId, built, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched,
        workspaceRoot: repo,
        defaultThreadEnvMode: "worktree",
      });
      const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provideContext(built));
      if (checkout !== "not a repository")
        yield* git.execute({
          operation: "test.setupRepo",
          cwd: repo,
          args: ["init", "-b", "main"],
        });
      if (checkout === "branch tip object missing")
        yield* fileSystem.writeFileString(`${repo}/.git/refs/heads/main`, `${"1".repeat(40)}\n`);
      if (checkout === "git refuses the repository") {
        yield* git.execute({
          operation: "test.setupRepo",
          cwd: repo,
          args: [...commitArgs, "-m", "init"],
        });
        // Git quotes the broken file's path in its refusal; that path must not read as "not a repository".
        yield* fileSystem.writeFileString(`${repo}/not a git repository`, "[core\n");
        yield* fileSystem.writeFileString(
          `${repo}/.git/config`,
          `[include]\n\tpath = ${repo}/not a git repository\n`,
        );
      }
      const result = (yield* call("t3_thread_launch", { title: "Fix", projectId })).at(-1)?.result;

      if (expected === "refused") {
        expect(result, checkout).toMatchObject({ code: "orchestration_error" });
        expect(launched, checkout).toHaveLength(0);
      } else {
        expect(
          launched.map((launch) => launch.workspaceStrategy.type),
          checkout,
        ).toEqual([expected]);
      }
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a client that is not a linked environment cannot import a thread", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { projectId, modelSelection, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "full-access",
        launched: [],
      });
      const result = yield* call("t3_thread_import", {
        source: {
          environmentId: EnvironmentId.make("elsewhere"),
          threadId: ThreadId.make("thread-there"),
          handoffId: "handoff-1",
        },
        projectId,
        title: "Moved",
        modelSelection,
        messages: [],
      });
      expect(result.at(-1)?.result).toMatchObject({ code: "capability_denied" });
    }),
  ),
);

it.effect("a client launches with the fallback for an exhausted default", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const launched: ThreadLaunch.ThreadLaunchInput[] = [];
      const fallbackModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.1-sol" };
      const providers: ServerProvider[] = ["claudeAgent", "codex"].map((driver) => ({
        instanceId: ProviderInstanceId.make(driver),
        driver: ProviderDriverKind.make(driver),
        enabled: true,
        installed: true,
        status: "ready",
        version: null,
        auth: { status: "authenticated" },
        checkedAt: "2026-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
        ...(driver === "claudeAgent"
          ? {
              usageLimits: {
                checkedAt: "2026-01-01T00:00:00Z",
                windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 100 }],
              },
            }
          : {}),
      }));
      const { projectId, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "full-access",
        launched,
        fallbackModel,
        providers,
      });
      const result = yield* call("t3_thread_launch", {
        projectId,
        title: "Fallback",
      });
      expect(result.at(-1)?.result).toMatchObject({
        modelSelection: fallbackModel,
      });
      expect(launched[0]?.modelSelection).toEqual(fallbackModel);
    }),
  ),
);

it.effect("an agent cannot delete the built-in scratch project, even with force", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const deleted: Array<ProjectId> = [];
      const { projectId, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "full-access",
        launched: [],
        isScratchProject: (id) => id === ProjectId.make("project:client-target"),
        onDeleteProject: (id) => {
          deleted.push(id);
        },
      });

      const refused = yield* call("t3_project_delete", { projectId, force: true });

      expect(deleted).toEqual([]);
      expect(refused.at(-1)?.result).toMatchObject({
        code: "invalid_request",
        message: expect.stringMatching(/scratch|no project/i),
      });
    }),
  ),
);

it.effect.each(["none", "all", "selected"])("limits Staff memory writes with %s scope", (scope) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { projectId, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched: [],
        callerThread: {
          ...liveThreadShell(ThreadId.make("thread:staff"), { runtimeMode: "auto" }),
          projectId: ProjectId.make("t3:staff:lead"),
          projectChat: {},
        },
        staffScope:
          scope === "selected"
            ? { scopedProjectIds: [ProjectId.make("project:client-target")] }
            : { allProjects: scope === "all" },
      });
      const projectMemory = { type: "addDecision", decision: "Use SQLite" } as const;
      const saved = yield* call("t3_project_update", { projectId, projectMemory });
      if (scope !== "selected") {
        expect(saved.at(-1)?.result).toMatchObject({ code: "capability_denied" });
        return;
      }
      expect((yield* readProjectMemory(saved.at(-1)?.result)).projectMemory.decisions).toHaveLength(
        1,
      );
      for (const update of [
        { projectId, projectMemory, scripts: [] },
        { projectId: ProjectId.make("project:other"), projectMemory },
      ]) {
        const reply = yield* call("t3_project_update", update);
        expect(reply.at(-1)?.result).toMatchObject({ code: "capability_denied" });
      }
    }),
  ),
);

it.effect("defaults a Staff memory write to the calling Staff", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const projectId = ProjectId.make("t3:staff:lead");
      const { call } = yield* clientLaunchHarness({
        seededProjectId: projectId,
        runtimeModeCeiling: "auto",
        launched: [],
        callerThread: {
          ...liveThreadShell(ThreadId.make("thread:staff"), { runtimeMode: "auto" }),
          projectId,
          projectChat: {},
        },
        staffScope: { scopedProjectIds: [ProjectId.make("project:other")] },
      });
      const projectMemory = { type: "addDecision", decision: "Meet on Saturdays" } as const;
      const saved = yield* call("t3_project_update", { projectMemory });
      expect(saved.at(-1)?.result).toMatchObject({
        id: projectId,
        projectMemory: { decisions: [{ decision: projectMemory.decision }] },
      });
    }),
  ),
);

it.effect.each(["auto", "auto-accept-edits"] as const)(
  "an %s coordinator can change only its own project memory",
  (runtimeMode) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { projectId, call } = yield* clientLaunchHarness({
          runtimeModeCeiling: runtimeMode,
          launched: [],
          callerThread: {
            ...liveThreadShell(ThreadId.make("thread:lead"), { runtimeMode }),
            projectId: ProjectId.make("project:client-target"),
            projectChat: {},
          },
        });
        const edit = (projectMemory: ProjectMemoryMutation) =>
          call("t3_project_update", { projectId, projectMemory }).pipe(
            Effect.flatMap((reply) => readProjectMemory(reply.at(-1)?.result)),
            Effect.map((reply) => reply.projectMemory),
          );
        const projectMemory = { type: "addDecision", decision: "Use SQLite" } as const;
        const { decisions } = yield* edit(projectMemory);
        const id = decisions[0]!.id;
        expect(
          (yield* edit({ type: "updateDecision", id, decision: "Use WAL" })).decisions[0]?.decision,
        ).toBe("Use WAL");
        expect((yield* edit({ type: "removeDecision", id })).decisions).toEqual([]);
        expect(
          (yield* edit({ type: "addLink", label: "Guide", url: "https://example.org" })).links,
        ).toHaveLength(1);
        for (const update of [
          { projectId, workspaceRoot: "/elsewhere" },
          { projectId, scripts: [] },
          { projectId, projectMemory, scripts: [] },
          { projectId, projectMemory, defaultModelSelection: null },
          { projectId: ProjectId.make("project:other"), projectMemory },
        ]) {
          const reply = yield* call("t3_project_update", update);
          expect(reply.at(-1)?.result).toMatchObject({ code: "capability_denied" });
        }
      }),
    ),
);

it.effect.each([
  { runtimeModeCeiling: "read-only" as const },
  { runtimeModeCeiling: "auto" as const },
  {
    runtimeModeCeiling: "auto" as const,
    callerThread: {
      ...liveThreadShell(ThreadId.make("thread:worker"), { runtimeMode: "auto" }),
      projectId: ProjectId.make("project:client-target"),
    },
  },
])("refuses project memory edits from a restricted client or worker %o", (caller) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { call, projectId } = yield* clientLaunchHarness({ ...caller, launched: [] });
      const reply = yield* call("t3_project_update", {
        projectId,
        projectMemory: { type: "addDecision", decision: "Use SQLite" },
      });
      expect(reply.at(-1)?.result).toMatchObject({ code: "capability_denied" });
    }),
  ),
);

it.effect("project memory edits preserve role overrides and other records", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { projectId, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "full-access",
        launched: [],
      });
      const edit = (projectMemory: ProjectMemoryMutation) =>
        call("t3_project_update", { projectId, projectMemory }).pipe(
          Effect.flatMap((reply) => readProjectMemory(reply.at(-1)?.result)),
          Effect.map((reply) => reply.projectMemory),
        );
      const missing = yield* call("t3_project_update", {
        projectMemory: { type: "addDecision", decision: "Use SQLite" },
      });
      expect(missing.at(-1)?.result).toMatchObject({ code: "target_required" });
      const added = yield* edit({
        type: "addDecision",
        decision: "Use SQLite",
        rationale: "Offline",
      });
      const decision = added.decisions[0]!;
      const roles = { primary: [{ instanceId: ProviderInstanceId.make("codex"), model: "test" }] };
      const changed = yield* call("t3_project_update", { projectId, projectRoleModels: roles });
      expect(changed.at(-1)?.result).toMatchObject({ projectMemory: added });
      const url = "https://example.org";
      const { links } = yield* edit({ type: "addLink", label: "Guide", url });
      const id = links[0]!.id;
      yield* edit({ type: "updateLink", id, label: "Docs", url });
      yield* edit({ type: "updateDecision", id: decision.id, decision: "Keep SQLite" });
      expect((yield* call("t3_project_read", { projectId })).at(-1)?.result).toMatchObject({
        projectRoleModels: roles,
        projectMemory: {
          decisions: [{ id: decision.id, createdAt: decision.createdAt, decision: "Keep SQLite" }],
          links: [{ id, label: "Docs", url }],
        },
      });
      expect((yield* edit({ type: "removeDecision", id: decision.id })).links).toHaveLength(1);
      expect(yield* edit({ type: "removeLink", id })).toEqual({ decisions: [], links: [] });
      expect(
        isProjectUpdate({
          projectId,
          projectMemory: { type: "addLink", label: "Invalid", url: "file:///tmp" },
        }),
      ).toBe(false);
    }),
  ),
);

it.effect("a project read reports the automatic pull that Settings applies", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { projectId, call } = yield* clientLaunchHarness({
        runtimeModeCeiling: "full-access",
        defaultAutoPull: true,
        launched: [],
      });

      const result = yield* call("t3_project_read", { projectId });

      expect(result.at(-1)?.result).toMatchObject({ id: projectId, autoPull: true });
      const model = { instanceId: ProviderInstanceId.make("codex"), model: "test" };
      const review = { ...model, model: "review" };
      const roles = { primary: [model], review: [review, model] };
      const update = (projectRoleModels: typeof roles | { review: null } | null) =>
        call("t3_project_update", { projectId, projectRoleModels });
      expect((yield* update(roles)).at(-1)?.result).toMatchObject({
        projectRoleModels: roles,
        effectiveProjectRoleModels: { worker: [model], review: [review, model] },
      });
      expect((yield* update({ review: null })).at(-1)?.result).toMatchObject({
        projectRoleModels: { primary: [model] },
        effectiveProjectRoleModels: { review: [model] },
      });
      expect((yield* call("t3_project_read", { projectId })).at(-1)?.result).toMatchObject({
        projectRoleModels: { primary: [model] },
        autoPull: true,
      });
      expect((yield* update(null)).at(-1)?.result).toHaveProperty("projectRoleModels", {});
      expect(
        isProjectUpdate({
          projectId,
          projectRoleModels: { review: [] },
        }),
      ).toBe(false);
    }),
  ),
);

it.effect(
  "migrates a live project chat once and resolves concurrent Staff and Chief requests",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const primary = { instanceId: ProviderInstanceId.make("codex"), model: "chat-model" };
        const { call, projectId, built } = yield* clientLaunchHarness({
          runtimeModeCeiling: "full-access",
          defaultRuntimeMode: "full-access",
          projectChatPrimaryModel: primary,
          providers: [
            {
              instanceId: primary.instanceId,
              driver: ProviderDriverKind.make("codex"),
              enabled: true,
              installed: true,
              status: "ready",
              version: null,
              auth: { status: "authenticated" },
              checkedAt: "2026-01-01T00:00:00Z",
              models: [
                { slug: primary.model, name: primary.model, isCustom: false, capabilities: null },
              ],
              slashCommands: [],
              skills: [],
            },
          ],
          launched: [],
        });
        const orchestrator = yield* OrchestratorV2.pipe(Effect.provideContext(built));
        const generic = yield* orchestrator
          .dispatch({
            type: "thread.create",
            commandId: CommandId.make("generic"),
            threadId: ThreadId.make("generic"),
            projectId,
            title: "Generic",
            modelSelection: primary,
            runtimeMode: "auto",
            interactionMode: "default",
            worktreePath: null,
            branch: null,
            createdBy: "agent",
            creationSource: "mcp",
            projectChat: {},
          })
          .pipe(Effect.flip);
        expect(generic._tag).toBe("OrchestratorDispatchError");
        const ensure = Effect.gen(function* () {
          const result = (yield* call("t3_project_chat_ensure", { projectId })).at(-1)!.result;
          if (!("created" in result)) return yield* Effect.fail(result);
          return result;
        });
        const legacy = yield* orchestrator
          .ensureProjectChat({
            projectId,
            commandId: CommandId.make("legacy"),
            runtimeMode: "auto",
            interactionMode: "default",
          })
          .pipe(Effect.provideContext(built));
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          threadId: legacy.threadId,
          commandId: CommandId.make("set-focus"),
          projectChat: { focus: "Prepare the release" },
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          threadId: legacy.threadId,
          commandId: CommandId.make("start-release"),
          messageId: MessageId.make("release"),
          text: "Prepare the release",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        const run = (yield* orchestrator.getThreadProjection(legacy.threadId)).runs[0]!;
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          commandId: CommandId.make("delegate-release"),
          parentThreadId: legacy.threadId,
          parentRunId: run.id,
          parentNodeId: run.rootNodeId!,
          task: "Check the release notes",
          completionWake: "always",
          modelSelection: primary,
          runtimeMode: "auto",
          interactionMode: "default",
          createdBy: "agent",
          creationSource: "mcp",
        });
        const before = yield* orchestrator.getThreadProjection(legacy.threadId);
        expect(before.subagents).toHaveLength(1);
        expect(before.messages).toHaveLength(1);
        yield* call("t3_project_update", {
          projectId,
          projectMemory: { type: "addLink", label: "Notes", url: "https://example.org/notes" },
        });
        const memory = yield* readProjectMemory(
          (yield* call("t3_project_update", {
            projectId,
            projectMemory: {
              type: "addDecision",
              decision: "Keep the link",
              rationale: "Continuity",
            },
          })).at(-1)?.result,
        );
        const migrate = migrateProjectChats().pipe(Effect.provideContext(built));
        yield* migrate;
        yield* migrate;
        const results = yield* Effect.all([ensure, ensure, ensure], { concurrency: "unbounded" });
        const migratedId = results[0].projectId;
        expect(migratedId).toMatch(/^t3:staff:/);
        for (const result of results)
          expect(result).toMatchObject({
            projectId: migratedId,
            created: false,
            threadId: legacy.threadId,
            link: expect.stringContaining(legacy.threadId),
          });
        const after = yield* orchestrator.getThreadProjection(legacy.threadId);
        expect(after.thread).toMatchObject({
          projectId: migratedId,
          title: "client-target",
          projectChat: before.thread.projectChat,
        });
        expect(after.messages).toEqual(before.messages);
        expect(after.runs).toEqual(before.runs);
        expect(after.subagents).toEqual(before.subagents);
        const child = yield* orchestrator.getThreadProjection(before.subagents[0]!.childThreadId!);
        expect(child.thread.projectId).toBe(projectId);
        expect(child.thread.lineage.parentThreadId).toBe(legacy.threadId);
        expect(
          (yield* call("t3_project_read", { projectId: migratedId })).at(-1)?.result,
        ).toMatchObject(memory);
        const chief = ensureChief().pipe(Effect.provideContext(built));
        const chiefs = yield* Effect.all([chief, chief], { concurrency: "unbounded" });
        expect(chiefs[0].threadId).toBe(chiefs[1].threadId);
        expect(chiefs.filter((item) => item.created)).toHaveLength(1);
        expect((yield* orchestrator.getThreadProjection(chiefs[0].threadId)).thread).toMatchObject({
          projectId: CHIEF_PROJECT_ID,
          title: "Chief",
        });
        const newStaff = (yield* call("t3_staff_create", {
          title: "Research",
          scopedProjectIds: [projectId],
        })).at(-1)?.result;
        expect(newStaff).toMatchObject({
          projectId: expect.stringMatching(/^t3:staff:/),
          link: expect.stringContaining("t3-thread://"),
        });
        const blank = (id: string, scopedProjectIds: readonly ProjectId[] = []) =>
          openStaff(
            { title: "New Staff", untitled: true, scopedProjectIds },
            {
              commandId: CommandId.make(id),
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          ).pipe(Effect.provideContext(built));
        const first = yield* blank("blank");
        expect(yield* blank("reopen")).toEqual(first);
        const scopedBlank = yield* blank("scoped", [projectId]);
        expect(scopedBlank.threadId).not.toBe(first.threadId);
        if (!newStaff || !("projectId" in newStaff)) return yield* Effect.die(newStaff);
        expect(scopedBlank.projectId).not.toBe(newStaff.projectId);
        expect(yield* blank("reopen-scoped", [projectId])).toEqual(scopedBlank);
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("name-blank"),
          threadId: first.threadId,
          title: "Planning",
        });
        expect((yield* blank("another")).threadId).not.toBe(first.threadId);
        yield* call("t3_staff_create", { title: "General" });
        yield* call("t3_staff_create", { title: "Everything", allProjects: true });
        const listed = (yield* call("t3_project_list", {})).at(-1)!.result;
        if (!("projects" in listed)) return yield* Effect.die(listed);
        expect(listed.projects).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ title: "General", allProjects: false, scopedProjectIds: [] }),
            expect.objectContaining({
              title: "Everything",
              allProjects: true,
              scopedProjectIds: [],
            }),
            expect.objectContaining({ id: CHIEF_PROJECT_ID, allProjects: true }),
          ]),
        );
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders.pipe(
          Effect.provideContext(built),
        );
        const staff = {
          projectId: yield* folders.createStaffProject({
            title: "Release",
            scopedProjectIds: [projectId],
          }),
        };
        const ensureStaff = () => call("t3_project_chat_ensure", staff);
        const chats = yield* Effect.all([ensureStaff(), ensureStaff()], {
          concurrency: "unbounded",
        });
        const resultsStaff = chats.map((chat) => chat.at(-1)!.result);
        expect(resultsStaff).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ ...staff, created: true }),
            expect.objectContaining({ ...staff, created: false }),
          ]),
        );
        const created = resultsStaff.find((result) => "created" in result && result.created);
        if (!created || !("threadId" in created)) return yield* Effect.die("Missing Staff chat");
        const { thread } = yield* orchestrator.getThreadProjection(created.threadId);
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          threadId: thread.id,
          commandId: CommandId.make("staff-focus"),
          projectChat: { focus: "Coordinate releases" },
        });
        const discover = Effect.fn(function* (includeArchived = false) {
          const result = (yield* call("t3_project_list", { includeArchived })).at(-1)!.result;
          if (!("projects" in result)) return yield* Effect.die(result);
          return result.projects.find((entry) => entry.id === staff.projectId);
        });
        expect(yield* discover()).toMatchObject({
          title: "Release",
          projectChatThreadId: thread.id,
          projectFocus: "Coordinate releases",
          scopedProjectIds: [projectId],
          settled: false,
        });
        yield* orchestrator.dispatch({
          type: "thread.settle",
          commandId: CommandId.make("settle-staff"),
          threadId: thread.id,
        });
        expect(yield* discover()).toBeUndefined();
        expect(yield* discover(true)).toMatchObject({ settled: true });
        yield* orchestrator.dispatch({
          type: "thread.unsettle",
          commandId: CommandId.make("reopen-staff"),
          threadId: thread.id,
          reason: "user",
        });
        expect(yield* discover()).toMatchObject({ projectChatThreadId: thread.id, settled: false });
        yield* folders.createStaffProject({ title: "Planning" });
        yield* folders.ensureScratchProject;
        const scratch = Option.getOrThrow(yield* folders.scratchRoot);
        const store = yield* ProjectionStore.ProjectionStoreV2.pipe(Effect.provideContext(built));
        const roots = [scratch, scratch] as const;
        const empty = yield* store.projectChatRecords(thread, { ordinal: 1 }, null, roots);
        expect(empty).toMatchObject({ projects: [], projectScope: "none" });
        const records = yield* store.projectChatRecords(thread, { ordinal: 1 }, null, roots, {
          allProjects: true,
        });
        expect(records.projectScope).toBe("all");
        expect(records.projects).toEqual([
          {
            projectId,
            name: "client-target",
            workspaceRoot: "/projects/client-target",
            projectChatThreadId: null,
            projectFocus: null,
            activeWork: 1,
            pendingQuestions: 0,
          },
        ]);
        const scoped = (ids: readonly ProjectId[]) =>
          store.projectChatRecords(thread, { ordinal: 1 }, null, roots, { scopedProjectIds: ids });
        expect((yield* scoped([staff.projectId, ProjectId.make("missing")])).projects).toEqual([]);
        expect((yield* scoped([projectId])).projects).toEqual(records.projects);
        const missing = yield* call("t3_project_chat_ensure", {
          projectId: ProjectId.make("missing"),
        });
        expect(missing.at(-1)?.result).toMatchObject({
          code: "invalid_request",
          message: "The project was not found.",
        });
      }),
    ),
);

it.effect.each([
  { runtimeModeCeiling: "read-only" as const },
  { runtimeModeCeiling: "full-access" as const, linked: true },
])("refuses project chat creation for %o", (caller) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { call, projectId } = yield* clientLaunchHarness({ ...caller, launched: [] });
      const result = yield* call("t3_project_chat_ensure", { projectId });
      expect(result.at(-1)?.result).toMatchObject({ code: "capability_denied" });
      const create = yield* call("t3_staff_create", {
        title: "Research",
        scopedProjectIds: [projectId],
      });
      expect(create.at(-1)?.result).toMatchObject({ code: "capability_denied" });
    }),
  ),
);

it.effect("a project chat uses the provider's default model and keeps a narrower runtime", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const instanceId = ProviderInstanceId.make("codex");
      const { call, projectId, built } = yield* clientLaunchHarness({
        runtimeModeCeiling: "full-access",
        defaultRuntimeMode: "approval-required",
        providers: [
          {
            instanceId,
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            status: "ready",
            version: null,
            auth: { status: "authenticated" },
            checkedAt: "2026-01-01T00:00:00Z",
            models: [
              { slug: "first", name: "First", isCustom: false, capabilities: null },
              {
                slug: "preferred",
                name: "Preferred",
                isCustom: false,
                isDefault: true,
                capabilities: null,
              },
            ],
            slashCommands: [],
            skills: [],
          },
        ],
        launched: [],
      });
      const result = (yield* call("t3_project_chat_ensure", { projectId })).at(-1)!.result;
      if (!("created" in result)) return yield* Effect.fail(result);
      const orchestrator = yield* OrchestratorV2.pipe(Effect.provideContext(built));
      const projection = yield* orchestrator.getThreadProjection(result.threadId);
      expect(projection.thread).toMatchObject({
        modelSelection: { instanceId, model: "preferred" },
        runtimeMode: "approval-required",
      });
    }),
  ),
);
