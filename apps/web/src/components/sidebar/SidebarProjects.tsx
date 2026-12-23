import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { groupProjects, projectStatuses, type ProjectStatus } from "../chat/projectStatus";
import { ProjectStatusBadge } from "../chat/ProjectStatusBadge";
import { useUiStateStore } from "~/uiStateStore";
import {
  isStaffProjectId,
  type EnvironmentId,
  type ContextMenuSource,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { T } from "gt-react";
import { LayoutDashboardIcon, MessagesSquareIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { useOpenQuestionCount } from "../questions/useOpenQuestions";
import { Badge } from "../ui/badge";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";

export function SidebarTabs({
  projects,
  select,
}: {
  projects: boolean;
  select: (projects: boolean) => void;
}) {
  return (
    <div className="mb-1 flex gap-1 rounded-lg bg-muted p-1">
      {[true, false].map((value) => (
        <button
          type="button"
          key={String(value)}
          aria-pressed={projects === value}
          onClick={() => select(value)}
          className={cn(
            "min-h-9 flex-1 rounded-md px-2 text-sm font-medium sm:min-h-7 sm:text-xs",
            projects === value
              ? "bg-background text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {value ? <T>Projects</T> : <T>General</T>}
        </button>
      ))}
    </div>
  );
}

function reveal(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "nearest" });
}

export function useProjectChatGroups(
  enabled: boolean,
  chats: ReadonlyMap<string, EnvironmentThreadShell>,
  threads: readonly EnvironmentThreadShell[],
  projectNames: ReadonlyMap<string, string>,
) {
  const visits = useUiStateStore((state) => (enabled ? state.threadLastVisitedAtById : null));
  if (!visits)
    return {
      groups: [],
      statuses: new Map<string, ProjectStatus>(),
    };
  const statuses = projectStatuses(threads, visits);
  const groups = groupProjects(
    Array.from(
      [...chats].filter(([, chat]) => !isStaffProjectId(chat.projectId)),
      ([key, chat]) => {
        const status = statuses.get(key);
        const title = projectNames.get(`${chat.environmentId}:${chat.projectId}`) ?? chat.title;
        return {
          key,
          chat,
          title,
          status,
          activity: status?.activity ?? Date.parse(chat.updatedAt),
        };
      },
    ),
  );
  return { groups, statuses };
}

export function SidebarProjects({
  groups,
  workerRows,
  onContextMenu,
  environments,
  navigate,
  activeKey,
  dashboard,
  blocking,
}: {
  onContextMenu: (
    ref: ScopedProjectRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  workerRows: ReadonlyMap<string, ReactNode>;
  groups: ReturnType<typeof useProjectChatGroups>["groups"];
  environments: ReadonlyMap<EnvironmentId, string>;
  navigate: (ref: ScopedThreadRef) => void;
  activeKey: string | null;
  dashboard: boolean;
  blocking: number;
}) {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const count = useOpenQuestionCount() + blocking;
  return (
    <>
      <SidebarMenuButton
        isActive={dashboard}
        ref={dashboard ? reveal : undefined}
        render={<Link to="/dashboard" />}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
        }}
      >
        <LayoutDashboardIcon />
        <span className="flex-1 truncate">
          <T>Dashboard</T>
        </span>
        {count > 0 && <Badge variant="warning">{count}</Badge>}
      </SidebarMenuButton>
      <div className="my-2 border-t border-sidebar-border" />
      {groups.map(({ kind, rows }) => (
        <section key={kind} className="mb-2">
          <h2 className="px-2 py-1 text-xs font-medium uppercase tracking-wide text-sidebar-muted-foreground">
            {kind === "active" ? <T>Active</T> : <T>Idle</T>}
          </h2>
          {rows.map(({ key, chat, title, status }) => {
            const active = key === activeKey;
            return (
              <Fragment key={key}>
                <SidebarMenuButton
                  ref={active ? reveal : undefined}
                  isActive={active}
                  onClick={() => navigate(scopeThreadRef(chat.environmentId, chat.id))}
                  onKeyDown={openContextMenuFromKeyboard}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    onContextMenu(
                      scopeProjectRef(chat.environmentId, chat.projectId),
                      { x: event.clientX, y: event.clientY },
                      contextMenuSourceOf(event),
                    );
                  }}
                  title={chat.projectChat?.focus}
                >
                  <MessagesSquareIcon />
                  <span className="min-w-0 flex-1 truncate" dir="auto">
                    {title}
                  </span>
                  {environments.size > 1 && (
                    <span className="max-w-12 truncate text-xs text-muted-foreground">
                      {environments.get(chat.environmentId)}
                    </span>
                  )}
                  {status && <ProjectStatusBadge status={status} />}
                </SidebarMenuButton>
                {workerRows.get(key)}
              </Fragment>
            );
          })}
        </section>
      ))}
    </>
  );
}
