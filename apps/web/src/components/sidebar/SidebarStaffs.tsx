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
import type { EnvironmentId, OrchestrationProjectShell, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon, MessagesSquareIcon, PlusIcon } from "lucide-react";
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
import type { ProjectStatus } from "../chat/projectStatus";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";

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
  const [archived, setArchived] = useState(false);
  const chief = useAtomValue(environmentProjects.chiefProjectAtom(props.environmentId));
  const projects = useAtomValue(environmentProjects.staffProjectsAtom(props.environmentId));
  const settled = new Set(
    Array.from(props.chats.values())
      .filter((chat) => chat.environmentId === props.environmentId && chat.settledAt)
      .map((chat) => chat.projectId),
  );
  const inactive = (project: OrchestrationProjectShell) =>
    project.archivedAt || settled.has(project.id);
  if (!props.canOperate && !projects.length && !chief) return null;
  return (
    <section className="mb-2 border-b border-sidebar-border pb-2">
      {chief && <StaffRow {...props} project={chief} />}
      <div className="flex items-center gap-1 pl-2">
        <h2 className="flex-1 truncate text-xs font-medium uppercase tracking-wide text-sidebar-muted-foreground">{gt`Staffs`}</h2>
        {label && <span className="max-w-24 truncate text-xs text-muted-foreground">{label}</span>}
        {props.canOperate && (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            title={gt`New Staff`}
            aria-label={gt`New Staff`}
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              edit({ kind: "create", environmentId: props.environmentId });
            }}
          >
            <PlusIcon />
          </Button>
        )}
      </div>
      {projects
        .filter((p) => !inactive(p))
        .map((project) => (
          <StaffRow key={project.id} {...props} project={project} />
        ))}
      {projects.some(inactive) && (
        <>
          <Button
            size="sm"
            variant="ghost-muted"
            aria-expanded={archived}
            onClick={() => setArchived(!archived)}
          >
            {archived ? gt`Hide archived` : gt`Show archived`}
          </Button>
          {archived &&
            projects
              .filter(inactive)
              .map((project) => <StaffRow key={project.id} {...props} project={project} />)}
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
}: StaffProps & { project: OrchestrationProjectShell }) {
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
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          {thread ? (
            <SidebarMenuButton isActive={activeKey === key} onClick={() => navigate(thread)}>
              {name}
            </SidebarMenuButton>
          ) : canOperate && !project.archivedAt ? (
            <StartProjectChat project={ref} navigateToThread={navigate}>
              {name}
            </StartProjectChat>
          ) : (
            <SidebarMenuButton disabled>{name}</SidebarMenuButton>
          )}
        </div>
        {canOperate && project.id !== CHIEF_PROJECT_ID && (
          <Menu>
            <MenuTrigger
              render={<Button size="icon-sm" variant="ghost-muted" aria-label={gt`More actions`} />}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => edit({ ...ref, kind: "rename" })}>{gt`Rename`}</MenuItem>
              <MenuItem onClick={() => edit({ ...ref, kind: "scope" })}>{gt`Edit scope`}</MenuItem>
              {threadId && !project.archivedAt && (
                <MenuItem
                  onClick={() =>
                    settled
                      ? void unsettle({ environmentId, input: { threadId, reason: "user" } })
                      : void settle({ environmentId, input: { threadId } })
                  }
                >
                  {settled ? gt`Un-settle thread` : gt`Settle thread`}
                </MenuItem>
              )}
              {(!settled || project.archivedAt) && (
                <MenuItem
                  onClick={() =>
                    void update({
                      environmentId,
                      input: { projectId: project.id, archived: !project.archivedAt },
                    })
                  }
                >
                  {project.archivedAt ? gt`Unarchive` : gt`Archive`}
                </MenuItem>
              )}
              <MenuItem
                variant="destructive"
                onClick={() => void removeStaff()}
              >{gt`Delete`}</MenuItem>
            </MenuPopup>
          </Menu>
        )}
      </div>
      {key && workerRows.get(key)}
    </>
  );
}
