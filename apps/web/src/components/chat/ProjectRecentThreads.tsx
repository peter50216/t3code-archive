import { standaloneThreadTitle } from "@t3tools/shared/projectChatTitle";
import { Link } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { T, useGT, useMessages } from "gt-react";
import { HistoryIcon } from "lucide-react";
import { useState } from "react";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useNowMinute } from "~/hooks/useNowMinute";
import { usePaletteThreadShells, useProject } from "~/state/entities";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

interface Props {
  project: ScopedProjectRef;
  draftId: DraftId;
}

export function ProjectRecentThreads(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" size="sm-touch" />}>
        <HistoryIcon aria-hidden />
        <T>Recent threads</T>
      </PopoverTrigger>
      <PopoverPopup side="top" width="lg" padding="compact">
        {open && <RecentRows {...props} close={() => setOpen(false)} />}
      </PopoverPopup>
    </Popover>
  );
}

function RecentRows({ project, draftId, close }: Props & { close: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const projectTitle = useProject(project)?.title;
  const threads = usePaletteThreadShells()
    .filter(
      (t) =>
        t.projectId === project.projectId &&
        t.environmentId === project.environmentId &&
        !t.projectChat &&
        !t.archivedAt &&
        t.lineage.relationshipToParent !== "subagent" &&
        !t.delegatedFrom &&
        !t.workflowRun,
    )
    .map((t) => ({
      thread: t,
      at: t.latestUserAuthoredMessageAt ?? t.latestUserMessageAt ?? t.createdAt,
    }))
    .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 10);
  if (!threads.length)
    return (
      <p className="text-muted-foreground text-sm">
        <T>No threads yet</T>
      </p>
    );
  return (
    <div className="divide-y divide-border">
      {threads.map(({ thread, at }) => {
        const title = standaloneThreadTitle(thread, projectTitle);
        const ref = scopeThreadRef(thread.environmentId, thread.id);
        return (
          <div key={thread.id} className="flex items-center gap-2 py-2">
            <Link
              className="min-w-0 flex-1 hover:underline"
              to="/$environmentId/$threadId"
              params={ref}
              title={gt`Open thread`}
              onClick={close}
            >
              <div className="truncate text-sm font-medium" dir="auto">
                {title}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                <time dateTime={at}>{formatRelativeTimeLabel(at, m, now)}</time> ·{" "}
                {thread.modelSelection.model}
              </div>
            </Link>
            <Button
              size="sm-touch"
              variant="outline"
              onClick={() => {
                const store = useComposerDraftStore.getState();
                const session = store.getDraftSession(draftId);
                if (
                  session?.projectId === project.projectId &&
                  session.environmentId === project.environmentId
                ) {
                  store.addThreadContexts(draftId, [threadContextRecord(ref, title)]);
                }
                close();
              }}
            >{gt`Attach to chat`}</Button>
          </div>
        );
      })}
    </div>
  );
}
