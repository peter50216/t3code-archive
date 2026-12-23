import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { shellSnapshotSequence } from "@t3tools/client-runtime/state/shell";
import { CHIEF_PROJECT_ID } from "@t3tools/contracts";
import type {
  ContextMenuSource,
  EnvironmentId,
  OrchestrationProjectShell,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { MessagesSquareIcon, PlusIcon } from "lucide-react";
import { threadEnvironment } from "~/state/threads";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useState, type ReactNode } from "react";
import { readLocalApi } from "~/localApi";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readThreadShells } from "~/state/entities";
import { readUnloadedThreadCount } from "~/state/olderSettledShelf";
import { environmentProjects, projectEnvironment } from "~/state/projects";
import { environmentShell } from "~/state/shell";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { staffDialogAtom } from "../StaffDialog";
import { StartProjectChat } from "../chat/ProjectChatEntry";
import { ProjectStatusBadge } from "../chat/ProjectStatusBadge";
import { groupStaffs, type ProjectStatus } from "../chat/projectStatus";
import { Button } from "../ui/button";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";
import { SidebarSettlementButton } from "./SidebarSettlementButton";

interface StaffProps {
  chats: ReadonlyMap<string, EnvironmentThreadShell>;
  workerRows: ReadonlyMap<string, ReactNode>;
  environmentId: EnvironmentId;
  canOperate: boolean;
  activeKey: string | null;
  navigate: (ref: ScopedThreadRef) => void;
  statuses: ReadonlyMap<string, ProjectStatus>;
}

export function SidebarStaffs({ label, ...props }: StaffProps & { label: string | undefined }) {
  const gt = useGT();
  const edit = useAtomSet(staffDialogAtom);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [showSettled, setShowSettled] = useState(false);
  const chief = useAtomValue(environmentProjects.chiefProjectAtom(props.environmentId));
  const projects = useAtomValue(environmentProjects.staffProjectsAtom(props.environmentId));
  const { groups, settled } = groupStaffs(
    props.environmentId,
    projects,
    props.chats,
    props.statuses,
  );
  if (!props.canOperate && !projects.length && !chief) return null;
  const actions = (
    <>
      {label && (
        <span className="max-w-24 shrink-0 truncate text-xs text-muted-foreground">{label}</span>
      )}
      {props.canOperate && (
        <span
          className={
            chief && !isMobile
              ? "pointer-events-none opacity-0 group-hover/chief:pointer-events-auto group-hover/chief:opacity-100 group-focus-within/chief:pointer-events-auto group-focus-within/chief:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
              : undefined
          }
        >
          <Button
            size="icon-sm"
            variant="ghost-muted"
            title={gt`New Staff`}
            aria-label={gt`New Staff`}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (isMobile) setOpenMobile(false);
              edit({ kind: "create", environmentId: props.environmentId });
            }}
          >
            <PlusIcon />
          </Button>
        </span>
      )}
    </>
  );
  return (
    <section className="mb-2 border-b border-sidebar-border pb-2">
      {chief ? (
        <StaffRow {...props} project={chief} actions={actions} />
      ) : (
        <div className="flex items-center justify-end gap-1">{actions}</div>
      )}
      {groups.map(({ kind, rows }) => (
        <section key={kind} className="mb-2">
          <h3 className="px-2 py-1 text-xs font-medium uppercase tracking-wide text-sidebar-muted-foreground">
            {kind === "active" ? <T>Active</T> : <T>Idle</T>}
          </h3>
          {rows.map(({ project }) => (
            <StaffRow key={project.id} {...props} project={project} />
          ))}
        </section>
      ))}
      {settled.length > 0 && (
        <>
          <Button
            size="sm"
            variant="ghost-muted"
            aria-expanded={showSettled}
            onClick={() => setShowSettled(!showSettled)}
          >
            {showSettled ? gt`Hide settled Staffs` : gt`Show settled Staffs`}
          </Button>
          {showSettled &&
            settled.map((project) => <StaffRow key={project.id} {...props} project={project} />)}
        </>
      )}
    </section>
  );
}

function StaffRow({
  environmentId,
  project,
  canOperate,
  navigate,
  activeKey,
  statuses,
  chats,
  workerRows,
  actions,
}: StaffProps & { project: OrchestrationProjectShell; actions?: ReactNode }) {
  const gt = useGT();
  const m = useMessages();
  const route = useNavigate();
  const edit = useAtomSet(staffDialogAtom);
  const update = useOrchestrationCommand(projectEnvironment.update);
  const remove = useOrchestrationCommand(projectEnvironment.delete);
  const ref = scopeProjectRef(environmentId, project.id);
  const threadId = useAtomValue(environmentProjects.staffThreadIdAtom(ref));
  const thread = threadId && scopeThreadRef(environmentId, threadId);
  const key = thread && scopedThreadKey(thread);
  const status = key && statuses.get(key);
  const settle = useOrchestrationCommand(threadEnvironment.settle);
  const unsettle = useOrchestrationCommand(threadEnvironment.unsettle);
  const settled = key && chats.get(key)?.settledAt;
  const isClosed = Boolean(settled || project.archivedAt);
  const closeStaff = async () => {
    if (threadId) await settle({ environmentId, input: { threadId } });
    // Before the first chat, only the project can store the closed state.
    else await update({ environmentId, input: { projectId: project.id, archived: true } });
  };
  const reopen = async () => {
    if (threadId && settled) {
      await unsettle({ environmentId, input: { threadId, reason: "user" } });
    } else if (project.archivedAt) {
      await update({ environmentId, input: { projectId: project.id, archived: false } });
    }
  };
  const removeStaff = async () => {
    const api = readLocalApi();
    if (!api) return;
    const member = { ...project, environmentId };
    const threads = readThreadShells();
    const { confirmedThreads, confirmationMessage } = planProjectRemoval(
      {
        members: [member],
        groupMemberCount: 1,
        hasOtherMembers: false,
        displayName: project.title,
        threads,
        unloadedThreadCount: readUnloadedThreadCount([member], threads),
        snapshotSequence: (id) =>
          shellSnapshotSequence(appAtomRegistry.get(environmentShell.stateValueAtom(id))),
      },
      m,
    );
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    const result = await remove({
      environmentId,
      input: { projectId: project.id, force: true, ...confirmedThreads(member) },
    });
    if (result._tag === "Success" && key && key === activeKey) await route({ to: "/dashboard" });
  };
  const canManage = canOperate && project.id !== CHIEF_PROJECT_ID;
  const showActions = async (position: { x: number; y: number }, source: ContextMenuSource) => {
    const api = readLocalApi();
    if (!api || !canManage) return;
    const picked = await settlePromise(() =>
      api.contextMenu.show(
        [
          { id: "rename", label: gt`Rename` },
          { id: "scope", label: gt`Edit scope` },
          isClosed ? { id: "reopen", label: gt`Reopen` } : { id: "settle", label: gt`Settle` },
          { id: "delete", label: gt`Delete`, destructive: true },
        ],
        position,
        source,
      ),
    );
    if (picked._tag === "Failure") return;
    switch (picked.value) {
      case "rename":
      case "scope":
        edit({ ...ref, kind: picked.value });
        break;
      case "settle":
        await closeStaff();
        break;
      case "reopen":
        await reopen();
        break;
      case "delete":
        await removeStaff();
    }
  };
  const name = (
    <>
      <MessagesSquareIcon />
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {project.id === CHIEF_PROJECT_ID ? gt`Chief` : project.title}
      </span>
      {status && <ProjectStatusBadge status={status} />}
    </>
  );
  return (
    <>
      <div
        className={
          actions
            ? "group/chief flex min-w-0 items-center gap-1"
            : "group/sidebar-row relative flex min-w-0"
        }
        onKeyDown={canManage ? openContextMenuFromKeyboard : undefined}
        onContextMenu={(event) => {
          if (!canManage) return;
          event.preventDefault();
          void showActions({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
        }}
      >
        {thread ? (
          <SidebarMenuButton isActive={activeKey === key} onClick={() => navigate(thread)}>
            {name}
          </SidebarMenuButton>
        ) : canOperate && !project.archivedAt ? (
          <StartProjectChat project={ref} navigateToThread={navigate}>
            {name}
          </StartProjectChat>
        ) : (
          <SidebarMenuButton
            disabled={!canManage}
            onClick={canManage ? () => void reopen() : undefined}
          >
            {name}
          </SidebarMenuButton>
        )}
        {canManage && (
          <SidebarSettlementButton
            settled={isClosed}
            label={isClosed ? gt`Reopen` : gt`Settle`}
            className="pointer-events-none absolute inset-y-0 right-0 shrink-0 opacity-0 transition-opacity focus-visible:pointer-events-auto focus-visible:static focus-visible:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:static group-any-hover/sidebar-row:opacity-100"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (isClosed) void reopen();
              else void closeStaff();
            }}
          />
        )}
        {actions}
      </div>
      {key && workerRows.get(key)}
    </>
  );
}
