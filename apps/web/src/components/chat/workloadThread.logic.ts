import type { OrchestrationProjectShell, OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { fileBasename } from "@t3tools/shared/path";

type WorkloadThread = Pick<
  OrchestrationV2ThreadShell,
  "id" | "projectId" | "worktreePath" | "activeRunId" | "status"
>;

function directory(path: string) {
  return path.replace(/[\\/]+$/, "") || "/";
}

export function resolveWorkloadThread<T extends WorkloadThread>(
  job: { readonly threadId?: string; readonly cwd?: string; readonly project: string },
  threads: readonly T[],
  projects: readonly Pick<OrchestrationProjectShell, "id" | "workspaceRoot">[],
): T | undefined {
  if (job.threadId) {
    const exact = threads.find((thread) => thread.id === job.threadId);
    if (exact) return exact;
  }
  const cwd = job.cwd && directory(job.cwd);
  if (cwd) {
    const matches = threads.filter(
      (thread) => thread.worktreePath && directory(thread.worktreePath) === cwd,
    );
    if (matches.length > 0) return matches.length === 1 ? matches[0] : undefined;
  }
  const worktrees = threads.filter(
    (thread) => thread.worktreePath && fileBasename(directory(thread.worktreePath)) === job.project,
  );
  if (worktrees.length > 0) return worktrees.length === 1 ? worktrees[0] : undefined;

  const roots = projects.filter((project) => directory(project.workspaceRoot) === cwd);
  const candidates = roots.length
    ? roots
    : projects.filter((project) => fileBasename(directory(project.workspaceRoot)) === job.project);
  if (candidates.length !== 1) return undefined;
  const active = threads.filter(
    (thread) =>
      thread.projectId === candidates[0]!.id &&
      thread.worktreePath === null &&
      (thread.activeRunId !== null || thread.status === "running"),
  );
  return active.length === 1 ? active[0] : undefined;
}
