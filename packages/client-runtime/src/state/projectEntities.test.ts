import { CHIEF_PROJECT_ID, EnvironmentId, ProjectId, type ServerConfig } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { PrimaryConnectionTarget } from "../connection/model.ts";
import { scopeThreadShell } from "./models.ts";
import { coordinatorThreadTitles, createEnvironmentProjectAtoms } from "./projectEntities.ts";
import { v2Project, v2ShellSnapshot, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const staffId = ProjectId.make("t3:staff:one");
const environmentId = EnvironmentId.make("local");
const remoteEnvironmentId = EnvironmentId.make("remote");

function makeHarness(withConfig = true) {
  const snapshotAtom = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make({
      ...v2ShellSnapshot,
      threads: [{ ...v2ThreadShell, projectId: staffId, projectChat: {} }],
      projects: [
        { ...v2Project, id: ProjectId.make("t3:staff:two") },
        { ...v2Project, id: staffId },
        { ...v2Project, id: CHIEF_PROJECT_ID, title: "Chief" },
        { ...v2Project, title: "No project" },
        {
          ...v2Project,
          title: "No project",
          id: ProjectId.make("ordinary"),
          workspaceRoot: "/repo",
        },
      ],
    }),
  );
  const configAtom = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make<
      | (Pick<ServerConfig, "scratchWorkspaceRoot"> & {
          revision?: number;
          settings?: Pick<ServerConfig["settings"], "projectSettingsOverrides">;
        })
      | null
    >(null),
  );
  const catalogValueAtom = Atom.make({
    isReady: true,
    entries: new Map(
      [environmentId, remoteEnvironmentId].map((id) => [
        id,
        {
          target: new PrimaryConnectionTarget({
            environmentId: id,
            label: id,
            httpBaseUrl: `https://${id}.example.test`,
            wsBaseUrl: `wss://${id}.example.test`,
          }),
          profile: Option.none(),
          enabled: true,
        },
      ]),
    ),
  });
  const projects = createEnvironmentProjectAtoms({
    catalogValueAtom,
    snapshotAtom,
    ...(withConfig ? { serverConfigValueAtom: configAtom } : {}),
  });
  return { registry: AtomRegistry.make(), projects, configAtom, snapshotAtom, catalogValueAtom };
}

it("labels Chief and Staffs without changing ordinary mobile rows or mixing environments", () => {
  const { registry, projects } = makeHarness();
  try {
    const coordinator = (projectId: ProjectId) =>
      scopeThreadShell(environmentId, { ...v2ThreadShell, projectId, projectChat: {} });
    const ordinary = scopeThreadShell(environmentId, v2ThreadShell);
    const coordinators = registry.get(projects.coordinatorProjectsAtom);
    const archived = new Map(
      [...coordinators].map(
        ([key, project]) => [key, { ...project, archivedAt: project.createdAt }] as const,
      ),
    );
    expect(
      coordinatorThreadTitles([coordinator(staffId)], archived, {
        chief: "Chief",
        staffs: "Staffs",
      }),
    ).toMatchObject([{ settledOverride: "settled", settledAt: v2Project.createdAt }]);
    const rows = coordinatorThreadTitles(
      [coordinator(CHIEF_PROJECT_ID), coordinator(staffId), ordinary],
      coordinators,
      { chief: "Chief", staffs: "Staffs" },
    );
    expect(rows.map((row) => row.title)).toEqual([
      "Chief",
      "Staffs · " + v2Project.title,
      ordinary.title,
    ]);
    expect(rows[2]).toBe(ordinary);
  } finally {
    registry.dispose();
  }
});

describe("project scratch identity", () => {
  it("updates a loaded project when config arrives, preserving unrelated projects and snapshots", () => {
    const { registry, projects, configAtom, snapshotAtom } = makeHarness();
    try {
      const initial = registry.get(projects.projectsAtom);
      expect(
        initial.some((project) => project.id === staffId || project.id === CHIEF_PROJECT_ID),
      ).toBe(false);
      expect(registry.get(projects.chiefProjectAtom(environmentId))?.title).toBe("Chief");
      expect(
        registry.get(projects.staffProjectsAtom(environmentId)).map((project) => project.id),
      ).toEqual(["t3:staff:two", staffId]);
      const ref = { environmentId, projectId: staffId };
      expect(registry.get(projects.staffThreadIdAtom(ref))).toBe(v2ThreadShell.id);
      expect(
        registry.get(
          projects.staffThreadIdAtom({ environmentId, projectId: ProjectId.make("t3:staff:two") }),
        ),
      ).toBeNull();
      const source = registry.get(snapshotAtom(environmentId));
      registry.set(configAtom(environmentId), {
        settings: { projectSettingsOverrides: { [staffId]: { scopedProjectIds: [v2Project.id] } } },
        scratchWorkspaceRoot: `${v2Project.workspaceRoot}/`,
      });
      const next = registry.get(projects.projectsAtom);

      expect(registry.get(projects.staffScopeAtom(ref))).toEqual({
        allProjects: false,
        scopedProjectIds: [v2Project.id],
      });
      expect(next[0]?.isScratch).toBe(true);
      expect(next[0]).not.toBe(initial[0]);
      expect(next.slice(1)).toEqual(initial.slice(1));
      for (let index = 1; index < initial.length; index++) {
        expect(next[index]).toBe(initial[index]);
      }
      expect(registry.get(snapshotAtom(environmentId))).toBe(source);
      expect(v2Project).not.toHaveProperty("isScratch");

      registry.set(configAtom(environmentId), {
        scratchWorkspaceRoot: v2Project.workspaceRoot,
        revision: 1,
      });
      expect(registry.get(projects.projectsAtom)).toBe(next);

      registry.set(configAtom(environmentId), { scratchWorkspaceRoot: "/repo" });
      const changedRoot = registry.get(projects.projectsAtom);
      expect(changedRoot[0]).not.toHaveProperty("isScratch");
      expect(changedRoot[1]?.isScratch).toBe(true);
      expect(changedRoot[2]).toBe(initial[2]);

      registry.set(configAtom(environmentId), null);
      expect(registry.get(projects.projectsAtom).every((project) => !project.isScratch)).toBe(true);
    } finally {
      registry.dispose();
    }
  });
});
