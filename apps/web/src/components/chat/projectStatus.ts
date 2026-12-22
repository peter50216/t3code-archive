import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell as Shell } from "@t3tools/client-runtime/state/models";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { hasUnseenRunFailure } from "@t3tools/client-runtime/state/thread-settled";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";

export type ProjectStatus = {
  kind: "approval" | "input" | "failed" | "working" | "done" | "idle";
  count: number;
  activity: number;
  lastCompletion: number;
};

function key(row: Shell) {
  return scopedThreadKey(scopeThreadRef(row.environmentId, row.id));
}

export function projectStatuses(
  threads: readonly Shell[],
  visits: Readonly<Record<string, string>>,
) {
  const children = new Map<string, Shell[]>();
  const chats: Shell[] = [];
  for (const row of threads) {
    if (row.archivedAt) continue;
    if (row.projectChat) {
      chats.push(row);
      continue;
    }
    const parent =
      row.delegatedFrom ??
      (row.lineage.relationshipToParent === "subagent" && row.lineage.parentThreadId
        ? scopeThreadRef(row.environmentId, row.lineage.parentThreadId)
        : null);
    if (!parent) continue;
    const parentKey = scopedThreadKey(parent);
    const siblings = children.get(parentKey);
    if (siblings) siblings.push(row);
    else children.set(parentKey, [row]);
  }
  const statuses = new Map<string, ProjectStatus>();
  for (const chat of chats) {
    const chatKey = key(chat);
    // The coordinator shows worker results, so a visit to either thread acknowledges them.
    const seen = resolveThreadLastVisitedAt(chat.lastVisitedAt, visits[chatKey]);
    let approvals = 0;
    let inputs = 0;
    let running = 0;
    let failed = false;
    let done = false;
    let lastCompletion = 0;
    let activity = 0;
    const family = [chat];
    for (const row of family) {
      const id = key(row);
      const workers = children.get(id);
      if (workers) family.push(...workers);
      if (row !== chat && row.settledAt) continue;
      const ownVisit = resolveThreadLastVisitedAt(row.lastVisitedAt, visits[id]);
      const lastVisitedAt = seen && (!ownVisit || seen > ownVisit) ? seen : ownVisit;
      const result = { latestRun: row.latestRun, source: row.source, lastVisitedAt };
      activity = Math.max(activity, Date.parse(row.updatedAt));
      approvals += Number(row.hasPendingApprovals);
      inputs += Number(row.hasPendingUserInput) + (row.openQuestionCount ?? 0);
      failed ||= hasUnseenRunFailure(result);
      if (row.latestRun?.status === "completed" && row.latestRun.completedAt) {
        done ||= hasUnseenCompletion({ ...result, lastVisitedAt: lastVisitedAt ?? row.createdAt });
        if (row !== chat)
          lastCompletion = Math.max(lastCompletion, Date.parse(row.latestRun.completedAt));
      }
      if (row !== chat && isThreadWorking(row)) running++;
    }
    // A shell can report a delegated request or run before the child arrives.
    if (!approvals && chat.pendingSubagentRequest === "approval") approvals++;
    if (!inputs && chat.pendingSubagentRequest === "user_input") inputs++;
    running = Math.max(running, chat.runningSubagentCount ?? 0);
    const kind = approvals
      ? "approval"
      : inputs
        ? "input"
        : failed
          ? "failed"
          : running || isThreadWorking(chat)
            ? "working"
            : done
              ? "done"
              : "idle";
    statuses.set(chatKey, {
      kind,
      count: approvals + inputs || (kind === "working" ? running : 0),
      activity,
      lastCompletion,
    });
  }
  return statuses;
}
