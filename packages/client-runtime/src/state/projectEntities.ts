import { CHIEF_PROJECT_ID, isStaffProjectId } from "@t3tools/contracts";
import type {
  EnvironmentId,
  OrchestrationProjectShell,
  OrchestrationV2ShellSnapshot,
  ProjectId,
  ScopedProjectRef,
  ServerConfig,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentThreadShell, EnvironmentProject } from "./models.ts";
import { isTopicStaffChat, scopeProject } from "./models.ts";
import { isScratchProject } from "./projects.ts";
import { type EnvironmentCatalogState, enabledEnvironmentIds } from "./connections.ts";
import { arrayElementsEqual, parseProjectKey, projectKey, projectRefsEqual } from "./entities.ts";

const EMPTY_PROJECTS: ReadonlyArray<OrchestrationProjectShell> = Object.freeze([]);
const EMPTY_SCOPE: readonly ProjectId[] = Object.freeze([]);
const EMPTY_PROJECT_INDEX: ReadonlyMap<ProjectId, OrchestrationProjectShell> = new Map();

export function coordinatorThreadTitles(
  threads: readonly EnvironmentThreadShell[],
  coordinators: ReadonlyMap<string, OrchestrationProjectShell>,
  labels: { chief: string; staffs: string },
) {
  if (!coordinators.size) return threads;
  const result: EnvironmentThreadShell[] = [];
  for (const thread of threads) {
    if (!thread.projectChat) {
      result.push(thread);
      continue;
    }
    const project = coordinators.get(projectKey(thread));
    if (project?.archivedAt && !isTopicStaffChat(thread)) continue;
    result.push({
      ...thread,
      ...(project?.archivedAt
        ? {
            settledOverride: "settled" as const,
            settledAt: thread.settledAt ?? project.archivedAt,
          }
        : {}),
      title:
        thread.projectId === CHIEF_PROJECT_ID
          ? labels.chief
          : labels.staffs + " · " + (project?.title ?? thread.title),
    });
  }
  return result;
}

export function createEnvironmentProjectAtoms(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly snapshotAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<OrchestrationV2ShellSnapshot | null>;
  readonly serverConfigValueAtom?: (environmentId: EnvironmentId) => Atom.Atom<
    | (Pick<ServerConfig, "scratchWorkspaceRoot"> & {
        readonly settings?: Pick<ServerConfig["settings"], "projectSettingsOverrides">;
      })
    | null
  >;
}) {
  const allProjectsAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get): ReadonlyArray<OrchestrationProjectShell> =>
        get(input.snapshotAtom(environmentId))?.projects ?? EMPTY_PROJECTS,
    ).pipe(Atom.withLabel(`environment-projects:${environmentId}`)),
  );

  const environmentProjectsAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const projects = get(allProjectsAtom(environmentId));
      return projects.some((project) => isStaffProjectId(project.id))
        ? projects.filter((project) => !isStaffProjectId(project.id))
        : projects;
    }),
  );

  const chiefProjectAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) => get(environmentProjectIndexAtom(environmentId)).get(CHIEF_PROJECT_ID) ?? null,
    ),
  );

  const staffProjectsAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) =>
      get(allProjectsAtom(environmentId)).filter(
        (project) => project.id !== CHIEF_PROJECT_ID && isStaffProjectId(project.id),
      ),
    ),
  );

  const staffThreadIdFamily = Atom.family((key: string) => {
    const { environmentId, projectId } = parseProjectKey(key);
    return Atom.make((get) =>
      isStaffProjectId(projectId)
        ? (get(input.snapshotAtom(environmentId))?.threads.find(
            (thread) =>
              thread.projectId === projectId && thread.projectChat && thread.archivedAt == null,
          )?.id ?? null)
        : null,
    );
  });

  const staffScopeFamily = Atom.family((key: string) => {
    const { environmentId, projectId } = parseProjectKey(key);
    return Atom.make((get) =>
      input.serverConfigValueAtom && isStaffProjectId(projectId)
        ? (get(input.serverConfigValueAtom(environmentId))?.settings?.projectSettingsOverrides[
            projectId
          ]?.scopedProjectIds ?? EMPTY_SCOPE)
        : EMPTY_SCOPE,
    );
  });

  const environmentProjectIndexAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ReadonlyMap<ProjectId, OrchestrationProjectShell> => {
      const projects = get(allProjectsAtom(environmentId));
      if (projects.length === 0) {
        return EMPTY_PROJECT_INDEX;
      }
      return new Map(projects.map((project) => [project.id, project] as const));
    }).pipe(Atom.withLabel(`environment-project-index:${environmentId}`)),
  );

  const environmentProjectRefsAtom = Atom.family((environmentId: EnvironmentId) => {
    let previous: ReadonlyArray<ScopedProjectRef> = [];
    return Atom.make((get) => {
      const next = get(environmentProjectsAtom(environmentId)).map((project) => ({
        environmentId,
        projectId: project.id,
      }));
      if (projectRefsEqual(previous, next)) {
        return previous;
      }
      previous = next;
      return next;
    }).pipe(Atom.withLabel(`environment-project-refs:${environmentId}`));
  });

  const projectAtomFamily = Atom.family((key: string) => {
    const ref = parseProjectKey(key);
    let previousSource: OrchestrationProjectShell | null = null;
    let previousIsScratch = false;
    let previousValue: EnvironmentProject | null = null;
    return Atom.make((get) => {
      const source = get(environmentProjectIndexAtom(ref.environmentId)).get(ref.projectId) ?? null;
      const scratch =
        source !== null &&
        isScratchProject(
          source,
          input.serverConfigValueAtom
            ? get(input.serverConfigValueAtom(ref.environmentId))?.scratchWorkspaceRoot
            : null,
        );
      if (source === previousSource && scratch === previousIsScratch) {
        return previousValue;
      }
      previousSource = source;
      previousIsScratch = scratch;
      previousValue =
        source === null
          ? null
          : {
              ...scopeProject(ref.environmentId, source),
              ...(scratch ? { isScratch: true as const } : {}),
            };
      return previousValue;
    }).pipe(Atom.withLabel(`environment-project:${key}`));
  });

  let previousProjectRefs: ReadonlyArray<ScopedProjectRef> = [];
  const projectRefsAtom = Atom.make((get) => {
    const refs: ScopedProjectRef[] = [];
    for (const environmentId of enabledEnvironmentIds(get(input.catalogValueAtom))) {
      refs.push(...get(environmentProjectRefsAtom(environmentId)));
    }
    if (projectRefsEqual(previousProjectRefs, refs)) {
      return previousProjectRefs;
    }
    previousProjectRefs = refs;
    return refs;
  }).pipe(Atom.withLabel("environment-project-refs"));

  let previousProjects: ReadonlyArray<EnvironmentProject> = [];
  const projectsAtom = Atom.make((get) => {
    const next = get(projectRefsAtom).flatMap((ref) => {
      const project = get(projectAtomFamily(projectKey(ref)));
      return project === null ? [] : [project];
    });
    if (arrayElementsEqual(previousProjects, next)) {
      return previousProjects;
    }
    previousProjects = next;
    return previousProjects;
  }).pipe(Atom.withLabel("environment-project-list"));

  const coordinatorProjectsAtom = Atom.make((get) => {
    const coordinators = new Map<string, OrchestrationProjectShell>();
    for (const environmentId of enabledEnvironmentIds(get(input.catalogValueAtom))) {
      for (const project of get(allProjectsAtom(environmentId))) {
        if (isStaffProjectId(project.id))
          coordinators.set(projectKey({ environmentId, projectId: project.id }), project);
      }
    }
    return coordinators;
  });

  const notArchived = Atom.make(false);
  const archivedStaff = Atom.family((key: string) =>
    Atom.make((get) => !!get(coordinatorProjectsAtom).get(key)?.archivedAt),
  );

  const projectConfigsReadyAtom = Atom.make((get) => {
    const catalog = get(input.catalogValueAtom);
    if (!catalog.isReady) return false;
    for (const environmentId of enabledEnvironmentIds(catalog)) {
      if (input.serverConfigValueAtom && get(input.serverConfigValueAtom(environmentId)) === null) {
        return false;
      }
    }
    return true;
  }).pipe(Atom.withLabel("environment-project-configs-ready"));

  return {
    coordinatorProjectsAtom,
    archivedStaffAtom: (thread: EnvironmentThreadShell | null | undefined) =>
      thread && isTopicStaffChat(thread) ? archivedStaff(projectKey(thread)) : notArchived,
    chiefProjectAtom,
    staffProjectsAtom,
    staffThreadIdAtom: (ref: ScopedProjectRef) => staffThreadIdFamily(projectKey(ref)),
    staffScopedProjectIdsAtom: (ref: ScopedProjectRef) => staffScopeFamily(projectKey(ref)),
    environmentProjectsAtom,
    environmentProjectIndexAtom,
    environmentProjectRefsAtom,
    projectRefsAtom,
    projectsAtom,
    projectConfigsReadyAtom,
    projectAtom: (ref: ScopedProjectRef) => projectAtomFamily(projectKey(ref)),
  };
}
