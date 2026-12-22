import { createFileRoute } from "@tanstack/react-router";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { groupProjects, projectStatuses } from "~/components/chat/projectStatus";
import { ProjectStatusBadge } from "~/components/chat/ProjectStatusBadge";
import { useUiStateStore } from "~/uiStateStore";
import { T } from "gt-react";
import { MessageCircleQuestionIcon } from "lucide-react";
import { ProjectChatEntry } from "~/components/chat/ProjectChatEntry";
import { isBlockingWorker } from "~/components/chat/workerRequest.logic";
import { WorkerRequest } from "~/components/chat/WorkerRequest";
import { groupOpenQuestions } from "~/components/questions/questions.logic";
import { QuestionThreadSection } from "~/components/questions/QuestionsView";
import { useOpenQuestionSources } from "~/components/questions/useOpenQuestions";
import { Badge } from "~/components/ui/badge";
import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { rememberDashboardTab } from "~/hooks/useSidebarProjectsTab";
import { useQuietThreadShells, useProjects } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "~/state/environments";

export const Route = createFileRoute("/_chat/dashboard")({
  component: Dashboard,
  onEnter: rememberDashboardTab,
});

function projectKey(environmentId: string, projectId: string) {
  return JSON.stringify([environmentId, projectId]);
}

function Dashboard() {
  const sources = useOpenQuestionSources();
  const groups = groupOpenQuestions(sources);
  const connected = new Set(useConnectedEnvironmentIds());
  const labels = new Map(useEnvironmentIdentities().map((e) => [e.environmentId, e.label]));
  const projects = useProjects().filter((p) => connected.has(p.environmentId) && !p.isScratch);
  const threads = useQuietThreadShells().filter(
    (t) => connected.has(t.environmentId) && !t.archivedAt,
  );
  const statuses = projectStatuses(
    threads,
    useUiStateStore((state) => state.threadLastVisitedAtById),
  );
  const waiting = threads.filter((t) => isBlockingWorker(t.source));
  const counts = new Map<string, number>();
  for (const group of groups) {
    const key = projectKey(group.environmentId, group.projectId);
    counts.set(key, (counts.get(key) ?? 0) + group.questions.length);
  }
  for (const worker of waiting) {
    const key = projectKey(worker.environmentId, worker.projectId);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const byProject = new Map<string, typeof threads>();
  for (const thread of threads) {
    const key = projectKey(thread.environmentId, thread.projectId);
    const rows = byProject.get(key);
    if (rows) rows.push(thread);
    else byProject.set(key, [thread]);
  }
  const cardGroups = groupProjects(
    projects.map((project) => {
      const key = projectKey(project.environmentId, project.id);
      const rows = byProject.get(key) ?? [];
      const chat = rows.find((t) => t.projectChat);
      const decisions = counts.get(key) ?? 0;
      const status = chat
        ? statuses.get(scopedThreadKey(scopeThreadRef(chat.environmentId, chat.id)))
        : undefined;
      const activity = rows.reduce(
        (at, row) => Math.max(at, Date.parse(row.updatedAt)),
        Math.max(Date.parse(project.updatedAt), status?.activity ?? 0),
      );
      const pending = status?.kind === "approval" || status?.kind === "input";
      const inboxCount = pending && decisions === status.count ? 0 : decisions;
      return { key, project, chat, inboxCount, status, decisions, title: project.title, activity };
    }),
  );
  const inboxEmpty = !groups.length && !waiting.length;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          <T>Dashboard</T>
        </h1>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-5 pb-safe sm:px-6">
          <section className="flex min-w-0 flex-col gap-4 border-b pb-5">
            <div className="flex items-center gap-2 text-sm">
              <MessageCircleQuestionIcon className="size-4 text-muted-foreground" />
              <h2 className="font-medium">
                {inboxEmpty ? (
                  sources.some((s) => s.result._tag === "Initial") ? (
                    <T>Loading questions…</T>
                  ) : (
                    <T>No open questions</T>
                  )
                ) : (
                  <T>Open questions</T>
                )}
              </h2>
            </div>
            {waiting.map((worker) => (
              <div
                key={JSON.stringify([worker.environmentId, worker.id])}
                className="mx-auto w-full max-w-3xl space-y-1"
              >
                <p className="truncate px-1 text-xs text-muted-foreground">
                  {
                    projects.find(
                      (p) => p.id === worker.projectId && p.environmentId === worker.environmentId,
                    )?.title
                  }
                </p>
                <WorkerRequest environmentId={worker.environmentId} worker={worker.source} />
              </div>
            ))}
            {groups.map((group) => (
              <div key={group.key} className="mx-auto w-full max-w-3xl">
                <QuestionThreadSection group={group} />
              </div>
            ))}
          </section>
          <section className="space-y-3">
            <h2 className="text-base font-semibold">
              <T>Projects</T>
            </h2>
            {!cardGroups.length && (
              <p className="text-sm text-muted-foreground">
                <T>No projects yet</T>
              </p>
            )}
            {cardGroups.map(({ kind, rows }) => (
              <section key={kind} className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {kind === "active" ? <T>Active</T> : <T>Idle</T>}
                </h3>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3">
                  {rows.map(({ key, project, chat, inboxCount, status }) => (
                    <article
                      key={key}
                      className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
                    >
                      <header className="flex min-w-0 items-center gap-2">
                        <h4 className="min-w-0 flex-1 truncate text-sm font-semibold" dir="auto">
                          {project.title}
                        </h4>
                        {connected.size > 1 && (
                          <Badge variant="secondary">
                            <span className="max-w-24 truncate">
                              {labels.get(project.environmentId) ?? project.environmentId}
                            </span>
                          </Badge>
                        )}
                        {inboxCount > 0 && (
                          <Badge variant="warning">
                            <MessageCircleQuestionIcon />
                            {inboxCount}
                          </Badge>
                        )}
                      </header>
                      {chat?.projectChat?.focus && (
                        <p className="line-clamp-3 text-sm wrap-anywhere" dir="auto">
                          {chat.projectChat.focus}
                        </p>
                      )}
                      <div className="mt-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {status ? (
                          <ProjectStatusBadge status={status} />
                        ) : (
                          <T>No project chat yet</T>
                        )}
                      </div>
                      <div>
                        <ProjectChatEntry
                          project={scopeProjectRef(project.environmentId, project.id)}
                          chatId={chat?.id ?? null}
                        />
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </section>
        </div>
      </div>
    </SidebarInset>
  );
}
