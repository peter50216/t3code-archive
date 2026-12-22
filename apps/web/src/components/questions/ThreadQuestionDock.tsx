import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, part, plural, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentScope } from "../../state/session";
import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import { QuestionCard } from "./QuestionsView";

export function ThreadQuestionDock({
  threadRef,
  projectId,
  prompts,
}: {
  threadRef: ScopedThreadRef;
  projectId: ProjectId;
  prompts: ReadonlyArray<ThreadPendingUserInput>;
}) {
  const m = useMessages();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const [expanded, setExpanded] = useState(true);
  const count = prompts.length;
  const title = m(
    msg`${plural(
      { count },
      {
        one: part`This thread has ${{ count }} open question`,
        other: part`This thread has ${{ count }} open questions`,
      },
    )}`,
  );
  return (
    <ComposerBanner.Root detached variant="info" className="mb-2">
      <div className="flex items-center justify-between gap-1 pe-2">
        <div className="flex min-w-0 items-center gap-1">
          <Button
            size="icon-xs"
            aria-label={title}
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <ChevronDownIcon /> : <ChevronUpIcon />}
          </Button>
          <span className="truncate">{title}</span>
        </div>
        <Link
          to="/questions"
          className="max-w-1/2 shrink-0 truncate text-muted-foreground underline-offset-2 hover:underline"
        >
          {m(msg({ context: "action: open the Questions page" })`Open questions`)}
        </Link>
      </div>
      {expanded && (
        <div className="max-h-[min(34dvh,22rem)] divide-y overflow-y-auto overscroll-contain">
          {prompts.map((prompt) => (
            <QuestionCard
              key={JSON.stringify([prompt.requestId, canOperate])}
              compact
              environmentId={threadRef.environmentId}
              projectId={projectId}
              canOperate={canOperate}
              item={{ threadId: threadRef.threadId, prompt }}
            />
          ))}
        </div>
      )}
    </ComposerBanner.Root>
  );
}
