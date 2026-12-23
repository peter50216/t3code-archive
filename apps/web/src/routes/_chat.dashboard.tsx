import { staffProjectScope } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { groupProjects, projectStatuses } from "~/components/chat/projectStatus";
import { ProjectStatusBadge, useProjectStatusLabels } from "~/components/chat/ProjectStatusBadge";
import { useUiStateStore } from "~/uiStateStore";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { MessageCircleQuestionIcon, SearchIcon, XIcon } from "lucide-react";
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
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  useEnvironments,
} from "~/state/environments";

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
  const scopes = new Map(
    useEnvironments().environments.map((environment) => [
      environment.environmentId,
      environment.serverConfig?.settings.projectSettingsOverrides,
    ]),
  );
  const byProject = new Map<string, typeof threads>();
  for (const thread of threads) {
    const scope = thread.projectChat
      ? staffProjectScope(thread.projectId, scopes.get(thread.environmentId)?.[thread.projectId])
          .scopedProjectIds
      : undefined;
    const key = projectKey(
      thread.environmentId,
      scope?.length === 1 ? scope[0]! : thread.projectId,
    );
    const rows = byProject.get(key);
    if (rows) rows.push(thread);
    else byProject.set(key, [thread]);
  }
  const cards = projects.map((project) => {
    const key = projectKey(project.environmentId, project.id);
    const rows = byProject.get(key) ?? [];
    const chat = rows.find((t) => t.projectChat && !t.settledAt);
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
  });
  const gt = useGT();
  const statusLabels = useProjectStatusLabels();
  const noChat = gt`No activity`;
  const [query, setQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  function clearSearch() {
    setQuery("");
    searchInput.current?.focus();
  }
  const term = query.trim().toLowerCase();
  const cardGroups = groupProjects(
    term
      ? cards.filter(({ project, chat, status }) => {
          const matches = (value?: string | null) => value?.toLowerCase().includes(term);
          return (
            matches(project.title) ||
            matches(chat?.projectChat?.focus) ||
            matches(labels.get(project.environmentId) ?? project.environmentId) ||
            matches(status ? statusLabels[status.kind] : noChat) ||
            matches(project.workspaceRoot) ||
            matches(project.repositoryIdentity?.displayName) ||
            matches(chat?.branch) ||
            project.trackedFolders?.some((folder) => matches(folder.name) || matches(folder.path))
          );
        })
      : cards,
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
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-base font-semibold">
                <T>Projects</T>
              </h2>
              {cards.length > 0 && (
                <div className="min-w-0 sm:w-72">
                  <InputGroup>
                    <InputGroupAddon>
                      <SearchIcon aria-hidden />
                    </InputGroupAddon>
                    <InputGroupInput
                      ref={searchInput}
                      role="searchbox"
                      dir="ltr"
                      enterKeyHint="search"
                      spellCheck={false}
                      autoComplete="off"
                      aria-label={gt`Search projects`}
                      placeholder={gt`Search projects`}
                      value={query}
                      onChange={(event) => setQuery(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key !== "Escape" || !query || event.defaultPrevented) return;
                        event.stopPropagation();
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                        event.preventDefault();
                        clearSearch();
                      }}
                    />
                    {query && (
                      <InputGroupAddon align="inline-end">
                        <Button
                          size="icon-sm"
                          variant="ghost-muted"
                          aria-label={gt`Clear search`}
                          onClick={clearSearch}
                        >
                          <XIcon />
                        </Button>
                      </InputGroupAddon>
                    )}
                  </InputGroup>
                </div>
              )}
            </div>
            {!cards.length ? (
              <p className="text-sm text-muted-foreground">
                <T>No projects yet</T>
              </p>
            ) : !cardGroups.length ? (
              <div
                role="status"
                className="flex flex-col items-center gap-3 py-8 text-sm text-muted-foreground"
              >
                <p>
                  <T>No matching projects.</T>
                </p>
                <Button size="sm" variant="outline" onClick={clearSearch}>
                  <T>Clear search</T>
                </Button>
              </div>
            ) : null}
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
                        {status ? <ProjectStatusBadge status={status} /> : noChat}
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
