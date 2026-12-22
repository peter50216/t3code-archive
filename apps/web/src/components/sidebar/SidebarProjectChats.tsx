import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, MessagesSquareIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

export function SidebarProjectChats({
  threads,
  projectNames,
  environments,
  navigate,
}: {
  threads: ReadonlyArray<EnvironmentThreadShell>;
  projectNames: ReadonlyMap<string, string>;
  environments: ReadonlyMap<EnvironmentId, string>;
  navigate: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const chats = threads.filter((t) => t.projectChat && !t.archivedAt);
  const first = chats[0];
  if (!first) return null;
  const title = (t: EnvironmentThreadShell) =>
    projectNames.get(`${t.environmentId}:${t.projectId}`) ?? t.title;
  const go = (t: EnvironmentThreadShell) => {
    setOpen(false);
    navigate(scopeThreadRef(t.environmentId, t.id));
  };
  if (chats.length === 1) {
    return (
      <Button size="sm-touch" variant="ghost-muted" onClick={() => go(first)}>
        <MessagesSquareIcon />
        <span className="min-w-0 flex-1 truncate text-left">
          {gt`Project chat`} · {title(first)}
        </span>
      </Button>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="sm-touch" variant="ghost-muted" />}>
        <MessagesSquareIcon />
        <span className="min-w-0 flex-1 truncate text-left">{gt`Project chats`}</span>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup align="start" padding="compact">
        <div className="flex max-h-[60dvh] flex-col overflow-y-auto">
          {chats.map((t) => (
            <Button
              size="sm-touch"
              key={JSON.stringify([t.environmentId, t.id])}
              variant="ghost"
              onClick={() => go(t)}
            >
              <span className="min-w-0 flex-1 truncate text-left">{title(t)}</span>
              {environments.size > 1 && (
                <span className="max-w-24 truncate text-xs text-muted-foreground">
                  {environments.get(t.environmentId)}
                </span>
              )}
            </Button>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
