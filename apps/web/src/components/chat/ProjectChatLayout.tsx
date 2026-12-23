import { createPortal } from "react-dom";
import { Toggle } from "../ui/toggle";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useAtomValue } from "@effect/atom-react";
import { environmentProjects } from "~/state/projects";
import { CHIEF_PROJECT_ID, isStaffProjectId } from "@t3tools/contracts";
import { StaffScope } from "../StaffDialog";
import { ProjectMemorySections } from "./ProjectMemorySections";
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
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
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleDotIcon,
  ListChecksIcon,
  MessageCircleQuestionIcon,
  Undo2Icon,
  PinIcon,
  PinOffIcon,
  Settings2Icon,
  TargetIcon,
  XIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { useDestinationThreadShells, useProjects } from "~/state/entities";
import { childThreadRequestsAtom, threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { childDockId } from "./ChildThreadApprovals";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { isBlockingWorker } from "./workerRequest.logic";
import { ProjectChatSettingsDialog } from "./ProjectChatSettingsDialog";
import { ProjectChatUsage } from "./ProjectChatUsage";

interface Props {
  progressTarget: HTMLSpanElement | null | undefined;
  thread: EnvironmentThreadShell | null;
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "providerTurns" | "attempts"> | null;
  tasks: ReadonlyArray<OrchestrationV2Subagent>;
  childShells: ReadonlyArray<OrchestrationV2ThreadShell>;
  childShellsComplete: boolean;
  sheet: boolean;
  editing: boolean;
  setEditing: (open: boolean) => void;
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

function workBucket(task: OrchestrationV2Subagent) {
  if (task.status === "completed") return "completed";
  if (task.status === "failed" || task.status === "interrupted" || task.status === "cancelled")
    return "stopped";
  return "active";
}

const indicators = {
  active: { Icon: CircleDotIcon, color: "text-primary" },
  completed: { Icon: CheckCircle2Icon, color: "text-success" },
  stopped: { Icon: CircleAlertIcon, color: "text-destructive" },
};

function WorkStatus({ task }: { task: OrchestrationV2Subagent }) {
  const gt = useGT();
  const bucket = workBucket(task);
  const { Icon, color } = indicators[bucket];
  const label =
    bucket === "completed" ? gt`Completed` : bucket === "stopped" ? gt`Stopped` : gt`In progress`;
  return <Icon aria-label={label} className={cn("size-4 shrink-0", color)} />;
}

function ProjectChat({
  progressTarget,
  thread,
  projection,
  tasks,
  childShells,
  childShellsComplete,
  settings,
  sheet,
  editing,
  setEditing,
  canOperate,
  children,
}: Props & { thread: EnvironmentThreadShell; settings: ProjectChatSettings }) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showSettled, setShowSettled] = useState(false);
  const settle = useOrchestrationCommand(threadEnvironment.settle);
  const unsettle = useOrchestrationCommand(threadEnvironment.unsettle);
  const [search, setSearch] = useState("");
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata);
  const waiting = childShells.filter(isBlockingWorker);
  const [focused, setFocused] = useState<ThreadId>();
  const projects = useProjects();
  const project = scopeProjectRef(thread.environmentId, thread.projectId);
  const scope = useAtomValue(environmentProjects.staffScopeAtom(project));
  const open = sheet ? sheetOpen : !collapsed;
  const setOpen = (value: boolean) => (sheet ? setSheetOpen(value) : setCollapsed(!value));
  const byChild = new Map<ThreadId, OrchestrationV2Subagent>();
  for (const task of tasks) {
    if (task.origin !== "app_owned" || !task.childThreadId) continue;
    const last = byChild.get(task.childThreadId);
    if (!last || taskTime(task) >= taskTime(last)) byChild.set(task.childThreadId, task);
  }
  const pins = (settings.pinnedThreadIds ?? []).filter((id) => !byChild.has(id));
  const shells = new Map(childShells.map((child) => [child.id, child]));
  const parentRef = scopeThreadRef(thread.environmentId, thread.id);
  const requests = useAtomValue(childThreadRequestsAtom(parentRef));
  const questionCount = requests.length;
  const owner = useOwnerWindow();
  const focusRequests = () => {
    if (sheet) setSheetOpen(false);
    owner.requestAnimationFrame(() => {
      const dock = owner.document.getElementById(childDockId(parentRef));
      dock?.scrollIntoView({ block: "nearest" });
      dock?.focus();
    });
  };
  const work: [ThreadId, OrchestrationV2Subagent][] = [];
  const settled: typeof work = [];
  const finished: ThreadId[] = [];
  const counts = { active: 0, completed: 0, stopped: 0 };
  for (const [id, task] of [...byChild].toSorted(
    ([, a], [, b]) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt),
  )) {
    const shell = shells.get(id);
    const bucket = workBucket(task);
    // Archived children can disappear from the family. A new task can precede its shell.
    if (shell?.archivedAt || (!shell && childShellsComplete && bucket !== "active")) continue;
    if (shell?.settledAt) {
      settled.push([id, task]);
      continue;
    }
    work.push([id, task]);
    counts[bucket]++;
    if (bucket !== "active" && shell) finished.push(id);
  }
  const badges = [
    { ...indicators.active, count: counts.active, label: gt`In progress` },
    { ...indicators.completed, count: counts.completed, label: gt`Completed` },
    { ...indicators.stopped, count: counts.stopped, label: gt`Stopped` },
  ].filter(({ count }) => count > 0);
  const progressLabel = [
    gt`Progress`,
    ...badges.map(({ label, count }) => `${label} ${count}`),
  ].join(", ");
  const progressContent = (
    <>
      {progressTarget && <ListChecksIcon className="size-4 sm:hidden" />}
      <span className={progressTarget ? "max-sm:hidden" : undefined}>
        <T>Progress</T>
      </span>
      {badges.map(({ Icon, color, count }, index) => (
        <span
          key={color}
          className={cn(
            "inline-flex items-center gap-0.5 tabular-nums",
            progressTarget && index > 0 && "max-sm:hidden",
          )}
        >
          <Icon className={cn("size-3.5", color)} />
          {count}
        </span>
      ))}
    </>
  );
  const showProgress = progressTarget === undefined && (sheet || !open);
  const showQuestions = (sheet || !open) && questionCount > 0;
  const showToolbar = showProgress || showQuestions || pins.length > 0;
  const settleWorker = (threadId: ThreadId) =>
    settle({ environmentId: thread.environmentId, input: { threadId } });
  const recent = useDestinationThreadShells(open || pins.length > 0)
    .filter(
      (item) =>
        (item.projectId === thread.projectId || scope.scopedProjectIds.includes(item.projectId)) &&
        item.environmentId === thread.environmentId &&
        !item.projectChat &&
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
  const visible = work.filter(
    ([id, task], index) => index < 8 || workBucket(task) === "active" || id === focused,
  );
  const workToShow = (showHistory ? work : visible).toSorted(
    ([a], [b]) => Number(b === focused) - Number(a === focused),
  );
  const write = async (
    projectChat: ProjectChatSettings,
    selected?: EnvironmentThreadShell["modelSelection"],
  ) => {
    const selection = selected ?? thread.modelSelection;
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
        : gt`Pin to coordinator`;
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
  const showItem = (id: ThreadId) => {
    setFocused(id);
    setSearch("");
    setOpen(true);
  };
  const attention = (id: ThreadId) => {
    const child = waiting.find((entry) => entry.id === id);
    if (child) return subagentRequest(child) === "approval" ? gt`Needs approval` : gt`Needs input`;
    if (
      requests.some(
        (entry) =>
          entry.thread.environmentId === thread.environmentId && entry.thread.threadId === id,
      )
    )
      return gt`Needs input`;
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
  const workerCard = ([id, task]: [ThreadId, OrchestrationV2Subagent]) => {
    const shell = shells.get(id);
    const target =
      shell && shell.projectId !== thread.projectId
        ? (projects.find(
            (entry) => entry.environmentId === thread.environmentId && entry.id === shell.projectId,
          )?.title ?? shell.projectId)
        : null;
    const isSettled = !!shell?.settledAt;
    const action = isSettled ? gt`Un-settle thread` : gt`Settle thread`;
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
          {target && (
            <span className="max-w-28 truncate text-xs text-muted-foreground" dir="auto">
              {target}
            </span>
          )}
          {canOperate && shell && (isSettled || workBucket(task) !== "active") && (
            <Button
              variant="ghost-muted"
              size={sheet ? "icon" : "icon-xs"}
              aria-label={action}
              title={action}
              onClick={() => {
                if (isSettled) {
                  if (settled.length === 1) setShowSettled(false);
                  setFocused(id);
                  void unsettle({
                    environmentId: thread.environmentId,
                    input: { threadId: id, reason: "user" },
                  });
                } else void settleWorker(id);
              }}
            >
              {isSettled ? <Undo2Icon /> : <CheckIcon />}
            </Button>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground">
          {request ? (
            <Link
              to="/dashboard"
              className="shrink-0 font-medium text-primary hover:underline max-sm:py-2 max-sm:text-sm"
            >
              {request}
            </Link>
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
              <span className="line-clamp-3 wrap-anywhere group-open/result:hidden" dir="auto">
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
  };
  const panel = (
    <div className="flex h-full min-h-0 min-w-0 flex-col max-sm:pb-safe">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:h-11 sm:gap-1">
        <h2 className="flex items-center gap-2 px-2 text-sm font-medium">
          <ListChecksIcon className="size-4" />
          <T>Progress</T>
        </h2>
        <span className="ml-auto" />
        {canOperate && (
          <Button
            size={sheet ? "icon" : "icon-sm"}
            variant="ghost-muted"
            aria-label={gt`Coordinator settings`}
            title={gt`Coordinator settings`}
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
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4">
        {isStaffProjectId(thread.projectId) && thread.projectId !== CHIEF_PROJECT_ID && (
          <StaffScope project={project} canOperate={canOperate} />
        )}
        {questionCount > 0 && (
          <button
            type="button"
            onClick={focusRequests}
            className="flex items-center gap-2 text-sm text-primary hover:underline"
          >
            <MessageCircleQuestionIcon className="size-4" />
            <T>Open questions</T> · {questionCount}
            <ChevronRightIcon className="size-4" />
          </button>
        )}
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
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h3 className="text-xs font-medium text-muted-foreground">
              <T>Delegated tasks</T>
            </h3>
            {canOperate && finished.length > 0 && (
              <Button
                size="sm-touch"
                variant="ghost-muted"
                onClick={() => {
                  for (const id of finished) void settleWorker(id);
                }}
              >
                <CheckIcon />
                <T>Settle finished</T>
              </Button>
            )}
          </div>
          {!work.length && !settled.length && (
            <p className="text-sm leading-relaxed text-muted-foreground">
              <T>Ask for work in the chat. Track it here.</T>
            </p>
          )}
          {workToShow.map(workerCard)}
          {visible.length < work.length && (
            <Button
              variant="ghost-muted"
              size="sm-touch"
              onClick={() => setShowHistory(!showHistory)}
            >
              {showHistory ? gt`Show less` : gt`Show more`}
            </Button>
          )}
          {settled.length > 0 && (
            <>
              <Button
                size="sm-touch"
                variant="ghost-muted"
                aria-expanded={showSettled}
                onClick={() => setShowSettled(!showSettled)}
              >
                <ChevronRightIcon className={showSettled ? "rotate-90" : undefined} />
                {gt`Settled (${{ count: settled.length }})`}
              </Button>
              {showSettled && settled.map(workerCard)}
            </>
          )}
        </section>
        {open && <ProjectMemorySections project={project} canOperate={canOperate} />}
        {(recent.length > 0 || pins.length > 0) && (
          <section className="space-y-2">
            <h3 className="text-xs font-medium text-muted-foreground">
              <T>Recent general threads</T>
            </h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <T>
                Delegated work syncs automatically. Pin a general thread to include its latest reply
                as a reference.
              </T>
            </p>
            {pins
              .filter((id) => !recent.some((item) => item.id === id))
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
    </div>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {progressTarget &&
          createPortal(
            <SharedTooltipTrigger
              render={<span className="flex" />}
              label={progressLabel}
              side="bottom"
            >
              <Toggle
                size="sm"
                variant="ghost"
                aria-label={progressLabel}
                pressed={open}
                onPressedChange={setOpen}
              >
                {progressContent}
              </Toggle>
            </SharedTooltipTrigger>,
            progressTarget,
          )}
        {(showToolbar || lastResult) && (
          <div className="flex min-w-0 shrink-0 flex-col gap-1 border-b px-3 py-1.5">
            {showToolbar && (
              <div className="flex min-w-0 items-center gap-1.5">
                {showProgress && (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    aria-label={progressLabel}
                    title={progressLabel}
                    onClick={() => setOpen(!open)}
                  >
                    {progressContent}
                  </Button>
                )}
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {pins.map((id) => {
                    const title = recent.find((t) => t.id === id)?.title;
                    if (!title) return null;
                    return (
                      <Button
                        key={id}
                        className="max-w-full shrink-0"
                        size="compact"
                        variant="secondary"
                        onClick={() => showItem(id)}
                        title={title}
                      >
                        <PinIcon />
                        <span className="min-w-0 max-w-32 truncate" dir="auto">
                          {title}
                        </span>
                      </Button>
                    );
                  })}
                </div>
                {showQuestions && (
                  <Button size="sm" variant="secondary" onClick={focusRequests}>
                    <MessageCircleQuestionIcon />
                    <span className="max-sm:sr-only">
                      <T>Questions</T>
                    </span>
                    {questionCount}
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
            <DialogTitle className="sr-only">{gt`Coordinator`}</DialogTitle>
            {panel}
          </DialogPopup>
        </Dialog>
      ) : (
        open && (
          <aside
            className="min-h-0 w-80 shrink-0 border-l bg-muted/20"
            aria-label={gt`Coordinator`}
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
            selection: thread.modelSelection,
          }}
          close={() => setEditing(false)}
          save={(selection, next) => write(next, selection)}
        />
      )}
    </div>
  );
}
