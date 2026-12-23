import { assert, it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { OrchestrationProjectShell } from "./orchestrationProject.ts";

import { ProjectId } from "./baseSchemas.ts";
import {
  CHIEF_PROJECT_ID,
  ProjectCreateStaffInput,
  ProjectUpdateStaffScopeInput,
  staffProjectScope,
  ProjectFaviconPath,
  ReceivedProjectIcon,
} from "./project.ts";

const decodeCreateStaff = Schema.decodeEffect(ProjectCreateStaffInput);
const decodeStaffScope = Schema.decodeEffect(ProjectUpdateStaffScopeInput);

effectIt.effect(
  "Staff scope defaults to none and an explicit all grant supersedes individual IDs",
  () =>
    Effect.gen(function* () {
      const id = ProjectId.make("t3:staff:test");
      for (const input of [{ title: "Research" }, { title: "Research", scopedProjectIds: [] }]) {
        assert.deepEqual(staffProjectScope(id, yield* decodeCreateStaff(input)), {
          allProjects: false,
          scopedProjectIds: [],
        });
      }
      const update = yield* decodeStaffScope({
        projectId: id,
        allProjects: true,
        scopedProjectIds: ["project"],
      });
      assert.deepEqual(staffProjectScope(id, update), { allProjects: true, scopedProjectIds: [] });
      assert.isTrue(staffProjectScope(CHIEF_PROJECT_ID, { allProjects: false }).allProjects);
    }),
);

const decodeFaviconPath = Schema.decodeUnknownEffect(ProjectFaviconPath);

effectIt.effect("project favicon paths accept only supported image files", () =>
  Effect.gen(function* () {
    assert.strictEqual(yield* decodeFaviconPath("brand/icon.svg"), "brand/icon.svg");
    assert.strictEqual(
      yield* decodeFaviconPath("Resources/AppIcon.icns"),
      "Resources/AppIcon.icns",
    );
    assert.strictEqual((yield* Effect.exit(decodeFaviconPath(".env")))._tag, "Failure");
  }),
);

effectIt.effect("project favicon paths keep edge whitespace in file names", () =>
  Effect.gen(function* () {
    assert.strictEqual(yield* decodeFaviconPath(" logo.png"), " logo.png");
    assert.strictEqual((yield* Effect.exit(decodeFaviconPath("   ")))._tag, "Failure");
    const shell = yield* decodeProjectShell({
      id: "project-1",
      title: "Project",
      workspaceRoot: "/tmp/project",
      defaultModelSelection: null,
      scripts: [],
      faviconPath: " logo.png",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.strictEqual(shell.faviconPath, " logo.png");
  }),
);
const decodeReceivedIcon = Schema.decodeUnknownEffect(ReceivedProjectIcon);
const decodeProjectShell = Schema.decodeUnknownEffect(OrchestrationProjectShell);

effectIt.effect("an icon kind from a newer server shows the default icon", () =>
  Effect.gen(function* () {
    assert.isNull(yield* decodeReceivedIcon({ kind: "image", url: "https://example.com/a.png" }));
    const shell = yield* decodeProjectShell({
      id: "project-1",
      title: "Project",
      workspaceRoot: "/tmp/project",
      defaultModelSelection: null,
      scripts: [],
      projectIcon: { kind: "image", url: "https://example.com/a.png" },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.isNull(shell.projectIcon);
    const broken = yield* Effect.exit(decodeReceivedIcon({ kind: "emoji" }));
    assert.strictEqual(broken._tag, "Failure");
  }),
);
