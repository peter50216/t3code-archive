import { useAtomValue } from "@effect/atom-react";
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  ScopedThreadRef,
  ProjectChatSettings,
  ThreadId,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { Link } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { useNowMinute } from "~/hooks/useNowMinute";
import { Input } from "../ui/input";
import {
  CheckCircle2Icon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleDotIcon,
  ListChecksIcon,
  MessageCircleQuestionIcon,
  PanelRightIcon,
  PinIcon,
  PinOffIcon,
  Settings2Icon,
  TargetIcon,
  XIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { useDestinationThreadShells } from "~/state/entities";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { groupOpenQuestions } from "../questions/questions.logic";
import { useOpenQuestionSources } from "../questions/useOpenQuestions";
import { QuestionCard, QuestionsView } from "../questions/QuestionsView";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { ChildApproval } from "./ChildThreadApprovals";
import { ProjectChatSettingsDialog } from "./ProjectChatSettingsDialog";
import { ProjectChatUsage } from "./ProjectChatUsage";

interface Props {
  thread: EnvironmentThreadShell | null;
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "providerTurns" | "attempts"> | null;
  tasks: ReadonlyArray<OrchestrationV2Subagent>;
  childShells: ReadonlyArray<OrchestrationV2ThreadShell>;
  sheet: boolean;
  canOperate: boolean;
  children: ReactNode;
}

export function ProjectChatLayout(props: Props) {
  const { thread, children } = props;
  const canvas = <div className="relative flex min-h-0 min-w-0 flex-1">{children}</div>;
  if (!thread?.projectChat) return canvas;
  return (
    <ProjectChat key={thread.id} {...props} thread={thread} settings={thread.projectChat}>
      {canvas}
    </ProjectChat>
  );
}

function ReferenceTime({ at }: { at: string }) {
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const m = useMessages();
  return (
    <time className="shrink-0 text-xs text-muted-foreground tabular-nums" dateTime={at}>
      {formatRelativeTimeLabel(at, m, now)}
    </time>
  );
}

function revealProjectItem(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "nearest" });
}

function taskTime(task: OrchestrationV2Subagent) {
  return DateTime.toEpochMillis(task.startedAt ?? task.updatedAt);
}

function WorkStatus({ task }: { task: OrchestrationV2Subagent }) {
  const gt = useGT();
  if (task.status === "completed")
    return <CheckCircle2Icon aria-label={gt`Completed`} className="size-4 shrink-0 text-success" />;
  if (task.status === "failed" || task.status === "interrupted" || task.status === "cancelled")
    return (
      <CircleAlertIcon aria-label={gt`Stopped`} className="size-4 shrink-0 text-destructive" />
    );
  return <CircleDotIcon aria-label={gt`In progress`} className="size-4 shrink-0 text-primary" />;
}

function WorkerResponse({
  thread,
  worker,
  canOperate,
}: {
  thread: ScopedThreadRef;
  worker: OrchestrationV2ThreadShell;
  canOperate: boolean;
}) {
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(thread));
  const requestId = worker.pendingRuntimeRequest?.id;
  const approval = requests?.approvals.find((item) => item.requestId === requestId);
  if (approval)
    return (
      <ChildApproval key={approval.requestId} entry={{ thread, title: worker.title, approval }} />
    );
  const prompt = requests?.userInputs.find((item) => item.requestId === requestId);
  if (prompt?.responseCapability !== "live") return null;
  return (
    <QuestionCard
      key={JSON.stringify([prompt.requestId, canOperate])}
      environmentId={thread.environmentId}
      projectId={worker.projectId}
      item={{ threadId: thread.threadId, prompt }}
      canOperate={canOperate}
    />
  );
}

function ProjectChat({
  thread,
  projection,
  tasks,
  childShells,
  settings,
  sheet,
  canOperate,
  children,
}: Props & { thread: EnvironmentThreadShell; settings: ProjectChatSettings }) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [questions, setQuestions] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [search, setSearch] = useState("");
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata);
  const sources = useOpenQuestionSources().filter(
    (source) => source.environmentId === thread.environmentId,
  );
  const groups = groupOpenQuestions(sources).filter(
    (group) => group.projectId === thread.projectId,
  );
  // The shared inbox includes only message-mode questions. A live request blocks its worker.
  const waiting = childShells.filter(
    (child) =>
      child.projectId === thread.projectId &&
      child.pendingRuntimeRequest?.blocking !== false &&
      subagentRequest(child) !== null,
  );
  const questionCount = groups.reduce((n, group) => n + group.questions.length, waiting.length);
  const [focused, setFocused] = useState<ThreadId>();
  const project = scopeProjectRef(thread.environmentId, thread.projectId);
  const open = sheet ? sheetOpen : !collapsed;
  const setOpen = (value: boolean) => (sheet ? setSheetOpen(value) : setCollapsed(!value));
  const pins = settings.pinnedThreadIds ?? [];
  const byChild = new Map<ThreadId, OrchestrationV2Subagent>();
  for (const task of tasks) {
    if (task.origin !== "app_owned" || !task.childThreadId) continue;
    const last = byChild.get(task.childThreadId);
    if (!last || taskTime(task) >= taskTime(last)) byChild.set(task.childThreadId, task);
  }
  const work = [...byChild].toSorted(
    ([, a], [, b]) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt),
  );
  const recent = useDestinationThreadShells(open || pins.length > 0)
    .filter(
      (item) =>
        item.projectId === thread.projectId &&
        item.environmentId === thread.environmentId &&
        item.id !== thread.id &&
        !item.archivedAt &&
        !item.delegatedFrom &&
        !item.workflowRun &&
        item.lineage.relationshipToParent !== "subagent" &&
        item.lineage.sideChat !== true,
    )
    .toSorted(
      (a, b) =>
        Date.parse(b.latestUserAuthoredMessageAt ?? b.createdAt) -
        Date.parse(a.latestUserAuthoredMessageAt ?? a.createdAt),
    );
  const query = search.trim().toLowerCase();
  const references =
    query && recent.length > 8
      ? recent.filter((row) => row.title.toLowerCase().includes(query)).slice(0, 30)
      : recent.filter(({ id }, index) => index < 8 || pins.includes(id));
  const lastRun = projection?.runs.findLast(
    (run) => run.startedAt !== null && run.status !== "rolled_back",
  );
  const lastTurn = projection?.providerTurns.findLast(
    (turn) => turn.runAttemptId === lastRun?.activeAttemptId,
  );
  const attempt = projection?.attempts.find((entry) => entry.id === lastRun?.activeAttemptId);
  const results = work.filter(
    ([, task]) =>
      task.completedAt &&
      (!lastRun || DateTime.isGreaterThan(task.completedAt, lastRun.requestedAt)),
  );
  const lastResult = results[0];
  const workToShow = work
    .filter(
      ([id, task], index) => index < 8 || pins.includes(id) || !task.completedAt || showHistory,
    )
    .toSorted(([a], [b]) => Number(b === focused) - Number(a === focused));
  const write = async (
    projectChat: ProjectChatSettings | null,
    selection = thread.modelSelection,
  ) => {
    if (pending) return false;
    setPending(true);
    const result = await updateMetadata({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        projectChat,
        ...(modelSelectionsEqual(selection, thread.modelSelection)
          ? {}
          : { modelSelection: selection }),
      },
    });
    setPending(false);
    return result._tag === "Success";
  };
  const pinButton = (id: ThreadId) => {
    if (!canOperate) return null;
    const pinned = pins.includes(id);
    const label = pinned
      ? gt`Unpin`
      : pins.length >= 4
        ? gt`Unpin a thread first`
        : gt`Pin to project chat`;
    return (
      <Button
        size={sheet ? "icon" : "icon-xs"}
        variant={pinned ? "secondary" : "ghost-muted"}
        title={label}
        aria-label={label}
        disabled={pending || (!pinned && pins.length >= 4)}
        onClick={() =>
          void write({
            ...settings,
            pinnedThreadIds: pinned ? pins.filter((item) => item !== id) : [...pins, id],
          })
        }
      >
        {pinned ? <PinOffIcon /> : <PinIcon />}
      </Button>
    );
  };
  const link = (id: ThreadId, label: string) => (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, id))}
      className="min-w-0 flex-1 truncate text-sm font-medium hover:underline max-sm:py-2.5"
      title={label}
      dir="auto"
    >
      {label}
    </Link>
  );
  const showWork = () => {
    setFocused(undefined);
    setQuestions(false);
    setOpen(true);
  };
  const showItem = (id: ThreadId) => {
    setFocused(id);
    setSearch("");
    setQuestions(false);
    setOpen(true);
  };
  const attention = (id: ThreadId) => {
    const child = waiting.find((entry) => entry.id === id);
    if (child) return subagentRequest(child) === "approval" ? gt`Needs approval` : gt`Needs input`;
    if (groups.some((group) => group.threadId === id)) return gt`Needs input`;
  };
  const state = (task: OrchestrationV2Subagent) => {
    switch (task.status) {
      case "completed":
        return gt`Completed`;
      case "failed":
        return gt`Failed`;
      case "cancelled":
      case "interrupted":
        return gt`Stopped`;
      case "idle":
      case "waiting":
        return gt`Waiting`;
      case "pending":
        return gt`Queued`;
      case "running":
        return gt`In progress`;
    }
  };
  const taskTitle = (task: OrchestrationV2Subagent) =>
    task.title || task.prompt.split("\n")[0] || gt`Worker`;
  const panel = (
    <div className="flex h-full min-h-0 min-w-0 flex-col max-sm:pb-safe">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:h-11 sm:gap-1">
        <Button
          variant={!questions ? "secondary" : "ghost-muted"}
          size="sm-touch"
          onClick={showWork}
        >
          <ListChecksIcon />
          <T>Progress</T>
        </Button>
        <Button
          variant={questions ? "secondary" : "ghost-muted"}
          size="sm-touch"
          onClick={() => setQuestions(true)}
        >
          <T>Questions</T>
          {questionCount > 0 && <span className="tabular-nums">{questionCount}</span>}
        </Button>
        <span className="ml-auto" />
        {canOperate && (
          <Button
            size={sheet ? "icon" : "icon-sm"}
            variant="ghost-muted"
            aria-label={gt`Project chat settings`}
            title={gt`Project chat settings`}
            onClick={() => setEditing(true)}
          >
            <Settings2Icon />
          </Button>
        )}
        <Button
          size={sheet ? "icon" : "icon-sm"}
          variant="ghost-muted"
          aria-label={gt`Close`}
          onClick={() => setOpen(false)}
        >
          <XIcon />
        </Button>
      </div>
      {questions ? (
        <QuestionsView sources={sources} projectId={thread.projectId}>
          {waiting.length > 0 &&
            waiting.map((worker) => {
              const ref = scopeThreadRef(thread.environmentId, worker.id);
              return (
                <section key={worker.id} className="flex min-w-0 flex-col gap-2">
                  <Link
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(ref)}
                    className="flex min-w-0 items-center gap-2 px-1 text-sm font-medium hover:underline max-sm:py-1"
                  >
                    <span className="min-w-0 flex-1 truncate" dir="auto">
                      {worker.title}
                    </span>
                    <span className="shrink-0 text-xs text-primary">
                      {subagentRequest(worker) === "approval" ? (
                        <T>Open approval</T>
                      ) : (
                        <T>Open question</T>
                      )}
                    </span>
                  </Link>
                  {worker.pendingRuntimeRequest && !worker.pendingRuntimeRequest.userOnly && (
                    <WorkerResponse thread={ref} worker={worker} canOperate={canOperate} />
                  )}
                </section>
              );
            })}
        </QuestionsView>
      ) : (
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4">
          <section className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <TargetIcon className="size-3.5" />
              <T>Project focus</T>
            </div>
            {settings.focus ? (
              <p className="whitespace-pre-wrap text-sm wrap-anywhere" dir="auto">
                {settings.focus}
              </p>
            ) : canOperate ? (
              <Button
                variant="outline"
                size="sm-touch"
                onClick={() => setEditing(true)}
              >{gt`Set project focus`}</Button>
            ) : null}
            <ProjectChatUsage
              usage={lastTurn?.turnTokenUsage}
              prepared={attempt?.preparedInputBytes}
              model={lastTurn?.model ?? thread.modelSelection.model}
            />
          </section>
          <section className="space-y-2">
            <h3 className="text-xs font-medium text-muted-foreground">
              <T>Delegated tasks</T>
            </h3>
            {!work.length && (
              <p className="text-sm leading-relaxed text-muted-foreground">
                <T>Ask for work in the chat. Track it here and pin what matters.</T>
              </p>
            )}
            {workToShow.map(([id, task]) => {
              const detail = task.result || task.progress;
              const request = attention(id);
              return (
                <article
                  key={id}
                  ref={id === focused ? revealProjectItem : undefined}
                  className={cn(
                    "space-y-1.5 rounded-lg border bg-background p-2.5",
                    id === focused && "border-primary/50",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <WorkStatus task={task} />
                    {link(id, taskTitle(task))}
                    {pinButton(id)}
                  </div>
                  <div className="flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground">
                    {request ? (
                      <button
                        type="button"
                        className="shrink-0 font-medium text-primary hover:underline max-sm:py-2 max-sm:text-sm"
                        onClick={() => setQuestions(true)}
                      >
                        {request}
                      </button>
                    ) : (
                      <span>{state(task)}</span>
                    )}
                    {!task.projectWorkUsage && task.model && (
                      <span className="truncate"> · {task.model}</span>
                    )}
                  </div>
                  {detail && (
                    <details className="group/result text-xs leading-relaxed text-muted-foreground">
                      <summary className="cursor-pointer list-none">
                        <span
                          className="line-clamp-3 wrap-anywhere group-open/result:hidden"
                          dir="auto"
                        >
                          {detail.slice(0, 280)}
                        </span>
                        <span className="hidden group-open/result:inline">{gt`Show less`}</span>
                      </summary>
                      <p className="mt-1 whitespace-pre-wrap wrap-anywhere" dir="auto">
                        {detail.slice(0, 2000)}
                      </p>
                    </details>
                  )}
                  <ProjectChatUsage
                    usage={task.projectWorkUsage?.usage}
                    prepared={task.projectWorkUsage?.prepared}
                    model={task.executedModel ?? task.model ?? ""}
                  />
                </article>
              );
            })}
            {work.length > 8 && (
              <Button
                variant="ghost-muted"
                size="sm-touch"
                onClick={() => setShowHistory(!showHistory)}
              >
                {showHistory ? gt`Show less` : gt`Show more`}
              </Button>
            )}
          </section>
          {(recent.length > 0 || pins.some((id) => !byChild.has(id))) && (
            <section className="space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">
                <T>Recent threads</T>
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                <T>
                  Pin a thread to include a short excerpt from its latest reply. It stays asleep.
                </T>
              </p>
              {pins
                .filter((id) => !byChild.has(id) && !recent.some((item) => item.id === id))
                .map((id) => (
                  <div className="flex items-center gap-2" key={id}>
                    <span className="flex-1 text-sm">{gt`Thread unavailable`}</span>
                    {pinButton(id)}
                  </div>
                ))}
              {recent.length > 8 && (
                <Input
                  type="search"
                  size="compact"
                  aria-label={gt`Search threads`}
                  placeholder={gt`Search threads`}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              )}
              {references.length === 0 && query && (
                <p className="text-xs text-muted-foreground">{gt`No threads found`}</p>
              )}
              {references.map(({ id, title, latestUserAuthoredMessageAt, createdAt }) => (
                <div
                  className={cn("flex items-center gap-2", focused === id && "text-primary")}
                  key={id}
                  ref={id === focused ? revealProjectItem : undefined}
                >
                  {link(id, title)}
                  <ReferenceTime at={latestUserAuthoredMessageAt ?? createdAt} />
                  {pinButton(id)}
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {(sheet || !open || pins.length > 0 || lastResult) && (
          <div className="flex min-w-0 shrink-0 flex-col gap-1 border-b px-3 py-1.5">
            {(sheet || !open || pins.length > 0) && (
              <div className="flex min-w-0 items-center gap-1.5">
                {(sheet || !open) && (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    onClick={() => {
                      setQuestions(false);
                      setOpen(!open || questions);
                    }}
                  >
                    <PanelRightIcon />
                    <T>Progress</T>
                    {work.length > 0 && <span>{work.length}</span>}
                  </Button>
                )}
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {pins.map((id) => {
                    const task = byChild.get(id);
                    const title = task ? taskTitle(task) : recent.find((t) => t.id === id)?.title;
                    if (!title) return null;
                    const update =
                      task &&
                      (attention(id) ??
                        (task.completedAt ? state(task) : task.progress || state(task)));
                    return (
                      <Button
                        key={id}
                        className="max-w-full shrink-0"
                        size={sheet && update ? "sm-touch" : "compact"}
                        variant="secondary"
                        onClick={() => showItem(id)}
                        title={update || title}
                      >
                        {task ? <WorkStatus task={task} /> : <PinIcon />}
                        <span className="flex min-w-0 items-center gap-1.5 text-left max-sm:flex-col max-sm:items-stretch max-sm:gap-0 max-sm:text-xs">
                          <span className="min-w-0 max-w-32 truncate" dir="auto">
                            {title}
                          </span>
                          {update && (
                            <span
                              className="min-w-0 max-w-40 truncate text-muted-foreground"
                              dir="auto"
                            >
                              {update}
                            </span>
                          )}
                        </span>
                      </Button>
                    );
                  })}
                </div>
                {(sheet || !open) && (
                  <Button
                    size="sm"
                    variant={questionCount ? "secondary" : "ghost-muted"}
                    onClick={() => {
                      setQuestions(true);
                      setOpen(true);
                    }}
                  >
                    <MessageCircleQuestionIcon />
                    <T>Questions</T>
                    {questionCount > 0 && <span>{questionCount}</span>}
                  </Button>
                )}
              </div>
            )}
            {lastResult && (
              <button
                type="button"
                className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-muted max-sm:min-h-10 max-sm:text-sm"
                onClick={() => showItem(lastResult[0])}
              >
                <WorkStatus task={lastResult[1]} />
                <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-1.5">
                  <span className="truncate text-xs text-muted-foreground sm:max-w-2/5" dir="auto">
                    {taskTitle(lastResult[1])}
                  </span>
                  <span className="hidden sm:inline">·</span>
                  <span className="min-w-0 truncate" dir="auto">
                    {lastResult[1].result?.slice(0, 280) || gt`Show details`}
                  </span>
                </span>
                {results.length > 1 && <span className="tabular-nums">+{results.length - 1}</span>}
                <ChevronRightIcon className="size-3.5 shrink-0" />
              </button>
            )}
          </div>
        )}
        {children}
      </div>
      {sheet ? (
        <Dialog open={sheetOpen} onOpenChange={setSheetOpen}>
          <DialogPopup
            className="h-[min(85dvh,44rem)] [@media(max-height:32rem)]:h-dvh"
            showCloseButton={false}
          >
            <DialogTitle className="sr-only">{gt`Project chat`}</DialogTitle>
            {panel}
          </DialogPopup>
        </Dialog>
      ) : (
        open && (
          <aside
            className={cn("min-h-0 w-80 shrink-0 border-l bg-muted/20", questions && "w-96")}
            aria-label={gt`Project chat`}
          >
            {panel}
          </aside>
        )
      )}
      {editing && (
        <ProjectChatSettingsDialog
          project={project}
          current={{
            settings,
            selection: settings.primaryModel ?? thread.modelSelection,
            detach: () => write(null),
          }}
          close={() => setEditing(false)}
          save={(selection, next) => write(next, selection)}
        />
      )}
    </div>
  );
}
