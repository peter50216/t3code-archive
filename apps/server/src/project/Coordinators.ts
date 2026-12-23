import {
  CHIEF_PROJECT_ID,
  staffProjectScope,
  CommandId,
  type ProjectCreateStaffInput,
  type RuntimeMode,
  type ProviderInteractionMode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { ManagedProjectFolders } from "./ManagedProjectFolders.ts";
import { ProjectService } from "./ProjectService.ts";

export const openStaff = Effect.fn("Coordinators.openStaff")(function* (
  input: ProjectCreateStaffInput & { readonly untitled?: boolean },
  options: Parameters<typeof createStaff>[1],
) {
  const projects = yield* ProjectService;
  if (input.untitled) {
    const store = yield* ProjectionStoreV2;
    const settings = yield* (yield* ServerSettingsService).getSettings;
    for (const { projectId, threadId } of yield* store.listStaffChats("blank")) {
      if (projectId === CHIEF_PROJECT_ID) continue;
      const scope = staffProjectScope(projectId, settings.projectSettingsOverrides[projectId]);
      const requested = staffProjectScope(projectId, input);
      if (
        scope.allProjects !== requested.allProjects ||
        scope.scopedProjectIds.length !== requested.scopedProjectIds.length ||
        !scope.scopedProjectIds.every((id) => requested.scopedProjectIds.includes(id))
      )
        continue;
      const project = yield* projects.getById(projectId);
      if (Option.isSome(project) && !project.value.archivedAt) return { projectId, threadId };
    }
  }
  return yield* createStaff(input, options);
});

export const createStaff = Effect.fn("Coordinators.createStaff")(function* (
  { untitled, ...input }: ProjectCreateStaffInput & { readonly untitled?: boolean },
  options: {
    commandId: CommandId;
    runtimeMode: RuntimeMode;
    interactionMode: ProviderInteractionMode;
  },
) {
  const folders = yield* ManagedProjectFolders;
  const projects = yield* ProjectService;
  const orchestrator = yield* OrchestratorV2;
  const projectId = yield* folders.createStaffProject(input);
  const { threadId } = yield* orchestrator
    .ensureProjectChat({ projectId, ...options, untitled: untitled === true })
    .pipe(
      Effect.onError(() =>
        projects
          .delete({ projectId, commandId: CommandId.make("server:staff:rollback:" + projectId) })
          .pipe(Effect.ignore({ log: true })),
      ),
    );
  return { projectId, threadId };
});

export const ensureChief = Effect.fn("Coordinators.ensureChief")(function* () {
  const folders = yield* ManagedProjectFolders;
  const orchestrator = yield* OrchestratorV2;
  yield* folders.createStaffProject({ title: "Chief" }, "chief");
  return yield* orchestrator.ensureProjectChat({
    projectId: CHIEF_PROJECT_ID,
    commandId: CommandId.make("server:chief:chat"),
    runtimeMode: "full-access",
    interactionMode: "default",
  });
});

// Startup runs before recovery and command admission. The metadata event is the commit point.
// A retry reuses the reserved workspace and leaves the original settings intact.
export const migrateProjectChats = Effect.fn("Coordinators.migrateProjectChats")(function* () {
  const store = yield* ProjectionStoreV2;
  const folders = yield* ManagedProjectFolders;
  const projects = yield* ProjectService;
  const settings = yield* ServerSettingsService;
  const orchestrator = yield* OrchestratorV2;
  for (const { projectId: sourceProjectId, threadId } of yield* store.listStaffChats("legacy")) {
    const source = yield* projects.getById(sourceProjectId);
    if (Option.isNone(source)) continue;

    const title = source.value.title;
    const projectId = yield* folders.createStaffProject(
      { title, scopedProjectIds: [sourceProjectId] },
      { sourceProjectId },
    );
    const previous = (yield* settings.getSettings).projectSettingsOverrides[sourceProjectId];
    yield* settings.updateProjectSettingsOverrides(projectId, (current) => ({
      ...current,
      scopedProjectIds: [sourceProjectId],
      ...(previous?.projectMemory && { projectMemory: previous.projectMemory }),
      ...(previous?.projectRoleModels && { projectRoleModels: previous.projectRoleModels }),
    }));
    yield* orchestrator.adoptProjectChat({ threadId, sourceProjectId, projectId, title });
  }
});
