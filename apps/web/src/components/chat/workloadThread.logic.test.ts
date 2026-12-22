import { ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { resolveWorkloadThread } from "./workloadThread.logic";

const project = { id: ProjectId.make("project"), workspaceRoot: "/src/repo/" };
const running = {
  id: ThreadId.make("parent"),
  projectId: project.id,
  worktreePath: null,
  activeRunId: RunId.make("run"),
  status: "running" as const,
};
const child = { ...running, id: ThreadId.make("child"), worktreePath: "/trees/t3-123/" };
const other = { ...child, id: ThreadId.make("other"), worktreePath: "/other/t3-123" };

it("prefers the child ID over a conflicting path and an exact path over duplicate names", () => {
  const threads = [running, child, other];
  const job = { project: "t3-123", cwd: "/other/t3-123/" };
  expect(resolveWorkloadThread({ ...job, threadId: child.id }, threads, [project])).toBe(child);
  expect(resolveWorkloadThread({ ...job, threadId: "unknown" }, threads, [project])).toBe(other);
  expect(resolveWorkloadThread({ project: "repo", cwd: "/trees/t3-123" }, threads, [project])).toBe(
    child,
  );
});

it("links legacy jobs only when the worktree is unique", () => {
  const job = { project: "t3-123" };
  expect(resolveWorkloadThread(job, [child], [])).toBe(child);
  expect(resolveWorkloadThread(job, [child, other], [])).toBeUndefined();
  expect(
    resolveWorkloadThread(
      { ...job, cwd: other.worktreePath },
      [other, { ...child, worktreePath: other.worktreePath }],
      [],
    ),
  ).toBeUndefined();
});

it("requires one active non-worktree thread in an unambiguous project", () => {
  const idle = {
    ...running,
    id: ThreadId.make("idle"),
    activeRunId: null,
    status: "idle" as const,
  };
  const job = { project: "repo" };
  const projects = [project, { id: ProjectId.make("other"), workspaceRoot: "/another/repo" }];
  expect(resolveWorkloadThread(job, [idle, child], [project])).toBeUndefined();
  expect(resolveWorkloadThread(job, [idle, child, running], [project])).toBe(running);
  expect(resolveWorkloadThread(job, [running], projects)).toBeUndefined();
  expect(resolveWorkloadThread({ ...job, cwd: "/src/repo" }, [running], projects)).toBe(running);
  expect(
    resolveWorkloadThread(job, [running, { ...running, id: idle.id }], [project]),
  ).toBeUndefined();
});
