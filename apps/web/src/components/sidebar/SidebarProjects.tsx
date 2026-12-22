import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { projectStatuses } from "../chat/projectStatus";
import { ProjectStatusBadge } from "../chat/ProjectStatusBadge";
import { useUiStateStore } from "~/uiStateStore";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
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

export function SidebarProjects({
  chats,
  threads,
  projectNames,
  environments,
  navigate,
  activeKey,
  dashboard,
  blocking,
}: {
  threads: readonly EnvironmentThreadShell[];
  chats: ReadonlyMap<string, EnvironmentThreadShell>;
  projectNames: ReadonlyMap<string, string>;
  environments: ReadonlyMap<EnvironmentId, string>;
  navigate: (ref: ScopedThreadRef) => void;
  activeKey: string | null;
  dashboard: boolean;
  blocking: number;
}) {
  const statuses = projectStatuses(
    threads,
    useUiStateStore((state) => state.threadLastVisitedAtById),
  );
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
      {Array.from(chats.values(), (chat) => {
        const ref = scopeThreadRef(chat.environmentId, chat.id);
        const key = scopedThreadKey(ref);
        const active = key === activeKey;
        const status = statuses.get(key);
        return (
          <SidebarMenuButton
            key={key}
            ref={active ? reveal : undefined}
            isActive={active}
            onClick={() => navigate(ref)}
            title={chat.projectChat?.focus}
          >
            <MessagesSquareIcon />
            <span className="min-w-0 flex-1 truncate" dir="auto">
              {projectNames.get(`${chat.environmentId}:${chat.projectId}`) ?? chat.title}
            </span>
            {environments.size > 1 && (
              <span className="max-w-12 truncate text-xs text-muted-foreground">
                {environments.get(chat.environmentId)}
              </span>
            )}
            {status && <ProjectStatusBadge status={status} />}
          </SidebarMenuButton>
        );
      })}
    </>
  );
}
