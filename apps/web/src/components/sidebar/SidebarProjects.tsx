import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import type { ContextMenuSource } from "@t3tools/contracts";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { projectStatuses, type ProjectStatus } from "../chat/projectStatus";
import { useUiStateStore } from "~/uiStateStore";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { T } from "gt-react";
import { ChevronRightIcon, LayoutDashboardIcon, FolderIcon } from "lucide-react";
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

export function useCoordinatorStatuses(
  enabled: boolean,
  threads: readonly EnvironmentThreadShell[],
) {
  const visits = useUiStateStore((state) => (enabled ? state.threadLastVisitedAtById : null));
  return visits ? projectStatuses(threads, visits) : new Map<string, ProjectStatus>();
}

export function SidebarProjects({
  groups,
  start,
  onContextMenu,
  dashboard,
  blocking,
}: {
  groups: readonly SidebarProjectSnapshot[];
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  start: (group: SidebarProjectSnapshot) => void;
  dashboard: boolean;
  blocking: number;
}) {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [collapsed, setCollapsed] = useLocalStorage(
    "sidebar-projects-collapsed",
    false,
    Schema.Boolean,
  );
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
      <h2>
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
          className="flex w-full items-center gap-1 rounded-(--control-radius) px-2 py-1 text-xs font-medium uppercase tracking-wide text-sidebar-muted-foreground hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5", collapsed ? "rtl:rotate-180" : "rotate-90")}
          />
          <T>Projects</T>
        </button>
      </h2>
      {!collapsed &&
        groups.map((group) => (
          <SidebarMenuButton
            key={group.projectKey}
            onClick={() => start(group)}
            onKeyDown={openContextMenuFromKeyboard}
            onContextMenu={(event) => {
              event.preventDefault();
              onContextMenu(
                group,
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
              );
            }}
          >
            <FolderIcon />
            <span className="min-w-0 flex-1 truncate" dir="auto">
              {group.displayName}
            </span>
          </SidebarMenuButton>
        ))}
    </>
  );
}
