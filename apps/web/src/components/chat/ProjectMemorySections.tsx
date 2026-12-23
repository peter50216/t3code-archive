import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  CHIEF_PROJECT_ID,
  PROJECT_MEMORY_LIMITS,
  type ProjectId,
  reportedScheduledRunStatus,
  type ProjectDecision,
  type ProjectLink,
  type ProjectMemoryMutation,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { requestConfirmDialog } from "~/confirmDialog";
import { useClientSettings } from "~/hooks/useSettings";
import { ensureLocalApi } from "~/localApi";
import { environmentProjects, projectEnvironment } from "~/state/projects";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

function Section({
  title,
  count,
  failures = 0,
  onCollapse,
  children,
}: {
  title: string;
  count: number;
  failures?: number;
  onCollapse?: (() => void) | undefined;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const gt = useGT();
  return (
    <section className="space-y-2 text-sm wrap-anywhere">
      <h3>
        <Button
          variant="ghost-muted"
          size="sm-touch"
          aria-expanded={expanded}
          onClick={() => {
            if (expanded) onCollapse?.();
            setExpanded(!expanded);
          }}
        >
          <ChevronRightIcon className={expanded ? "rotate-90" : undefined} />
          {title} <span className="tabular-nums">{count}</span>
          {failures > 0 && (
            <span className="rounded-full bg-destructive/10 px-1.5 text-xs text-destructive">{gt`${{ count: failures }} failed`}</span>
          )}
        </Button>
      </h3>
      {expanded && children}
    </section>
  );
}

function ScheduledChecks({ environmentId, projectId }: ScopedProjectRef) {
  const gt = useGT();
  const m = useMessages();
  const format = useClientSettings((settings) => settings.timestampFormat);
  const { data, error } = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    m,
  );
  const tasks = (data?.tasks ?? []).filter(
    (task) =>
      task.projectId === projectId &&
      task.enabled &&
      !task.blockedByPolicy &&
      (task.schedule.type === "interval" || task.schedule.type === "fixed_time"),
  );
  const statuses = {
    failed: gt`Failed`,
    running: gt`Running`,
    queued: gt`Queued`,
    succeeded: gt`Succeeded`,
    never: gt`Never run`,
  };
  return (
    <Section
      title={gt`Scheduled Checks`}
      count={tasks.length}
      failures={tasks.filter((task) => reportedScheduledRunStatus(task) === "failed").length}
    >
      {error && <p role="alert">{error}</p>}
      {tasks.map((task) => {
        const status = reportedScheduledRunStatus(task);
        return (
          <div key={task.id}>
            <p dir="auto">{task.title}</p>
            <p className="text-xs text-muted-foreground">
              <span className={status === "failed" ? "text-destructive" : undefined}>
                {statuses[status]}
              </span>
              {" · "}
              {scheduleLabel(task.schedule, format, data?.timeZone, task.nextRunAt, m)}
            </p>
          </div>
        );
      })}
      <Link
        className="text-xs text-primary hover:underline"
        to="/settings/scheduled-tasks"
        search={{ environmentId }}
      >{gt`Manage scheduled tasks`}</Link>
    </Section>
  );
}

type Editor = { projectId: ProjectId } & (
  | { kind: "decision"; item?: ProjectDecision }
  | { kind: "link"; item?: ProjectLink }
);

function memoryRows<T extends { id: string }>(
  owners: readonly ProjectId[],
  items: (owner: ProjectId) => readonly T[] | undefined,
  identity: (item: T) => string,
) {
  const seen = new Set<string>();
  return owners.flatMap((owner) => {
    const entries = items(owner) ?? [];
    const rows = entries.filter((item) => !seen.has(identity(item)));
    for (const item of rows) seen.add(identity(item));
    return rows.map((item) => ({ owner, item, key: JSON.stringify([owner, item.id]) }));
  });
}

function MemoryEditor({
  editor,
  pending,
  cancel,
  save,
}: {
  editor: Editor;
  pending: boolean;
  cancel: () => void;
  save: (change: ProjectMemoryMutation) => Promise<void>;
}) {
  const gt = useGT();
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const value = (name: string) => String(data.get(name) ?? "").trim();
        const detail = value("detail");
        if (editor.kind === "decision") {
          const item = editor.item;
          void save({
            ...(item ? { type: "updateDecision", id: item.id } : { type: "addDecision" }),
            decision: value("title"),
            ...(detail ? { rationale: detail } : {}),
            ...(item?.sourceThreadId ? { sourceThreadId: item.sourceThreadId } : {}),
          });
        } else {
          void save({
            ...(editor.item ? { type: "updateLink", id: editor.item.id } : { type: "addLink" }),
            label: value("title"),
            url: value("url"),
            ...(detail ? { note: detail } : {}),
          });
        }
      }}
    >
      {editor.kind === "decision" ? (
        <>
          <Input
            name="title"
            required
            pattern=".*\S.*"
            maxLength={PROJECT_MEMORY_LIMITS.decision}
            aria-label={gt`Decision`}
            placeholder={gt`Decision`}
            defaultValue={editor.item?.decision}
          />
          <Textarea
            name="detail"
            maxLength={PROJECT_MEMORY_LIMITS.rationale}
            aria-label={gt`Rationale`}
            placeholder={gt`Rationale`}
            defaultValue={editor.item?.rationale}
          />
        </>
      ) : (
        <>
          <Input
            name="title"
            required
            pattern=".*\S.*"
            maxLength={PROJECT_MEMORY_LIMITS.label}
            aria-label={gt`Label`}
            placeholder={gt`Label`}
            defaultValue={editor.item?.label}
          />
          <Input
            name="url"
            required
            type="url"
            pattern="https?://.+"
            maxLength={PROJECT_MEMORY_LIMITS.url}
            aria-label={gt`URL`}
            placeholder="https://"
            defaultValue={editor.item?.url}
          />
          <Input
            name="detail"
            maxLength={PROJECT_MEMORY_LIMITS.note}
            aria-label={gt`Note`}
            placeholder={gt`Note`}
            defaultValue={editor.item?.note}
          />
        </>
      )}
      <div className="flex gap-1">
        <Button size="sm-touch" type="submit" disabled={pending}>{gt`Save`}</Button>
        <Button
          size="sm-touch"
          type="button"
          variant="ghost-muted"
          disabled={pending}
          onClick={cancel}
        >{gt`Cancel`}</Button>
      </div>
    </form>
  );
}

export function ProjectMemorySections({
  project,
  canOperate,
}: {
  project: ScopedProjectRef;
  canOperate: boolean;
}) {
  const { environmentId, projectId } = project;
  const gt = useGT();
  const overrides = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.settings.projectSettingsOverrides,
  );
  const scope = useAtomValue(environmentProjects.staffScopeAtom(project));
  const projects = useAtomValue(environmentProjects.environmentProjectIndexAtom(environmentId));
  const owners =
    projectId === CHIEF_PROJECT_ID ? [projectId] : [projectId, ...scope.scopedProjectIds];
  const memory = overrides?.[projectId]?.projectMemory;
  const links = memoryRows(
    owners,
    (id) => overrides?.[id]?.projectMemory?.links,
    (item) => item.url,
  );
  const decisions = memoryRows(
    owners,
    (id) => overrides?.[id]?.projectMemory?.decisions,
    (item) => item.decision,
  ).sort((a, b) => Date.parse(b.item.createdAt) - Date.parse(a.item.createdAt));
  const source = (owner: ProjectId) =>
    owners.length > 1 && (
      <p dir="auto" className="text-xs font-medium text-muted-foreground">
        {projects.get(owner)?.title ?? owner}
      </p>
    );
  const update = useOrchestrationCommand(projectEnvironment.update);
  const [pending, setPending] = useState(false);
  const [editor, setEditor] = useState<Editor>();
  const [all, setAll] = useState(false);
  const save = async (owner: ProjectId, projectMemory: ProjectMemoryMutation) => {
    if (pending || !canOperate) return;
    setPending(true);
    const result = await update({ environmentId, input: { projectId: owner, projectMemory } });
    setPending(false);
    if (result._tag === "Success") setEditor(undefined);
  };
  const actions = (target: Required<Editor>) =>
    canOperate &&
    !editor && (
      <div className="flex shrink-0">
        <Button
          variant="ghost-muted"
          size="icon-sm"
          disabled={pending}
          aria-label={gt`Edit`}
          onClick={() => setEditor(target)}
        >
          <PencilIcon />
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-sm"
          disabled={pending}
          aria-label={gt`Delete`}
          onClick={async () => {
            const title = target.kind === "decision" ? target.item.decision : target.item.label;
            const message = gt`Delete "${{ title }}"?`;
            if (await requestConfirmDialog(message, { variant: "destructive" })) {
              await save(target.projectId, {
                type: target.kind === "decision" ? "removeDecision" : "removeLink",
                id: target.item.id,
              });
            }
          }}
        >
          <Trash2Icon />
        </Button>
      </div>
    );
  const cancel = () => setEditor(undefined);
  const form = canOperate && editor && (
    <MemoryEditor
      editor={editor}
      pending={pending}
      cancel={cancel}
      save={(change) => save(editor.projectId, change)}
    />
  );
  const add = (kind: Editor["kind"]) => {
    if (!canOperate) return null;
    if (editor?.kind === kind) return editor.item ? null : form;
    return (
      <Button
        variant="ghost-muted"
        size="sm-touch"
        disabled={
          pending ||
          !!editor ||
          (kind === "decision"
            ? (memory?.decisions.length ?? 0) >= PROJECT_MEMORY_LIMITS.decisions
            : (memory?.links.length ?? 0) >= PROJECT_MEMORY_LIMITS.links)
        }
        onClick={() => setEditor({ kind, projectId })}
      >
        <PlusIcon />
        {kind === "decision" ? gt`Add decision` : gt`Add link`}
      </Button>
    );
  };
  return (
    <>
      <ScheduledChecks {...project} />
      <Section
        title={gt`Decisions`}
        count={decisions.length}
        onCollapse={editor?.kind === "decision" ? cancel : undefined}
      >
        {(all ? decisions : decisions.slice(0, 3)).map(({ owner, item, key }) =>
          editor?.kind === "decision" &&
          editor.projectId === owner &&
          editor.item?.id === item.id ? (
            <div key={key}>
              {source(owner)}
              {form}
            </div>
          ) : (
            <div key={key} className="flex items-start gap-1">
              <div className="min-w-0 flex-1">
                {source(owner)}
                <p dir="auto">{item.decision}</p>
                {item.rationale && (
                  <p dir="auto" className="text-xs text-muted-foreground">
                    {item.rationale}
                  </p>
                )}
                <time className="text-xs text-muted-foreground" dateTime={item.createdAt}>
                  {new Date(item.createdAt).toLocaleDateString()}
                </time>
                {item.sourceThreadId && (
                  <Link
                    className="ms-2 text-xs text-primary hover:underline"
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(
                      scopeThreadRef(environmentId, item.sourceThreadId),
                    )}
                  >{gt`Source thread`}</Link>
                )}
              </div>
              {actions({ kind: "decision", item, projectId: owner })}
            </div>
          ),
        )}
        {decisions.length > 3 && (
          <Button
            size="sm-touch"
            variant="ghost-muted"
            disabled={editor?.kind === "decision"}
            onClick={() => setAll(!all)}
          >
            {all ? gt`Show less` : gt`Show more`}
          </Button>
        )}
        {add("decision")}
      </Section>
      <Section
        title={gt`Links`}
        count={links.length}
        onCollapse={editor?.kind === "link" ? cancel : undefined}
      >
        {links.map(({ owner, item, key }) =>
          editor?.kind === "link" && editor.projectId === owner && editor.item?.id === item.id ? (
            <div key={key}>
              {source(owner)}
              {form}
            </div>
          ) : (
            <div key={key} className="flex items-start gap-1">
              <div className="min-w-0 flex-1">
                {source(owner)}
                <a
                  className="text-primary hover:underline"
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(event) => {
                    event.preventDefault();
                    void ensureLocalApi().shell.openExternal(item.url);
                  }}
                >
                  {item.label}
                </a>
                <p className="text-xs text-muted-foreground">{new URL(item.url).hostname}</p>
                {item.note && (
                  <p dir="auto" className="text-xs">
                    {item.note}
                  </p>
                )}
              </div>
              {actions({ kind: "link", item, projectId: owner })}
            </div>
          ),
        )}
        {add("link")}
      </Section>
    </>
  );
}
