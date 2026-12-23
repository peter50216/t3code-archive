import type {
  ModelSelection,
  ProjectChatSettings,
  ProjectModelRole,
  ProjectId,
  ProjectRoleModels,
  ServerSettings,
  ServerProvider,
} from "@t3tools/contracts";
import { resolveProjectRoleModels } from "@t3tools/shared/usageLimits";

export type RoleChanges = Partial<Record<ProjectModelRole, readonly ModelSelection[] | null>>;

export function changeRoles(base: ProjectRoleModels, changes: RoleChanges): ProjectRoleModels {
  const result = { ...base };
  for (const role of Object.keys(changes) as ProjectModelRole[]) {
    const list = changes[role];
    if (list?.length) result[role] = list;
    else delete result[role];
  }
  return result;
}

export function legacyRoles(chat?: ProjectChatSettings | null): ProjectRoleModels {
  const primary = [chat?.primaryModel, chat?.fallbackModel].filter((model) => model != null);
  return {
    ...(primary.length ? { primary } : {}),
    ...(chat?.workerModel ? { worker: [chat.workerModel] } : {}),
    ...(chat?.reviewModel ? { review: [chat.reviewModel] } : {}),
  };
}

export function globalRoles(
  settings: ServerSettings,
  providers: readonly ServerProvider[],
): ProjectRoleModels {
  const roles = { ...settings.projectRoleModels };
  if (!roles.primary && (settings.projectChatPrimaryModel || settings.projectChatFallbackModel)) {
    roles.primary = resolveProjectRoleModels({
      settings,
      providers,
      projectId: null,
      role: "primary",
    });
  }
  if (settings.projectChatWorkerModel) roles.worker ??= [settings.projectChatWorkerModel];
  if (settings.projectChatReviewModel) roles.review ??= [settings.projectChatReviewModel];
  return roles;
}

export const clearLegacyModels = {
  projectChatPrimaryModel: null,
  projectChatFallbackModel: null,
  projectChatWorkerModel: null,
  projectChatReviewModel: null,
};

export function withProjectRoles(
  settings: ServerSettings,
  projectId: ProjectId,
  projectRoleModels: ProjectRoleModels,
): ServerSettings {
  return {
    ...settings,
    projectSettingsOverrides: {
      ...settings.projectSettingsOverrides,
      [projectId]: { ...settings.projectSettingsOverrides[projectId], projectRoleModels },
    },
  };
}
