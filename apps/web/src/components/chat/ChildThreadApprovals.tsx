import { useProject } from "../../state/entities";
import { newMessageId } from "~/lib/utils";
import { QuestionCard } from "../questions/QuestionsView";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SecretRequestCard } from "./SecretRequestCard";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import {
  childRequestKey,
  childPlanResponse,
  type ChildThreadApproval,
  type ChildThreadRequest,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";
import { useEnvironmentScope } from "../../state/session";
import { childThreadRequestsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ApprovalText } from "./ApprovalText";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";

export function ChildApproval({ entry }: { entry: ChildThreadApproval }) {
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const gt = useGT();
  const messages = useMessages();
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = entry;
  return (
    <section
      aria-label={gt`Approval from ${{ title: entry.title }}`}
      className="rounded-lg border border-border bg-background p-3 text-xs"
    >
      <p className="mb-2 font-medium">
        <T>
          Approval needed from <Var>{entry.title}</Var>
        </T>
      </p>
      {approval.pushHooks ? (
        <>
          <p className="mb-1">{messages(PUSH_HOOKS_APPROVAL_QUESTION)}</p>
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        </>
      ) : (
        <ApprovalText text={approval.detail || approval.requestKind} />
      )}
      {approval.appName ? <p className="mt-2 text-muted-foreground">{approval.appName}</p> : null}
      {approval.responseCapability !== "live" ? (
        <p className="mt-2 text-warning">
          <T>Provider process is gone. Interrupt or restart the child thread to respond.</T>
        </p>
      ) : null}
      {approval.reason ? <p className="mt-2 text-muted-foreground">{approval.reason}</p> : null}
      {approval.fullAccessOverride ? (
        <p className="mt-2 text-muted-foreground">
          {fullAccessOverrideExplanation(approval.fullAccessOverride, messages)}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <ComposerPendingApprovalActions
          environmentId={entry.thread.environmentId}
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={async (requestId, decision) => {
            if (!canRespond || responding) return;
            setResponding(true);
            setError(null);
            const result = await respond({
              environmentId: entry.thread.environmentId,
              input: { threadId: entry.thread.threadId, requestId, decision },
            });
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const failure = squashAtomCommandFailure(result);
              setError(
                failure instanceof Error
                  ? failure.message
                  : gt`Failed to submit approval decision.`,
              );
            }
            setResponding(false);
            return result;
          }}
        />
      </div>
      {error !== null ? (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function ChildResponse({ entry }: { entry: ChildThreadRequest }) {
  const canOperate = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const project = useProject(
    entry.kind === "plan"
      ? { environmentId: entry.thread.environmentId, projectId: entry.child.projectId }
      : null,
  );
  const start = useAtomCommand(threadEnvironment.startTurn);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const gt = useGT();
  if (entry.kind === "approval") return <ChildApproval entry={entry} />;
  const { environmentId, threadId } = entry.thread;
  return (
    <section className="min-w-0 shrink-0">
      <p className="mb-1 text-sm font-medium" dir="auto">
        {entry.title}
      </p>
      {entry.kind === "secret" ? (
        entry.row.item.type === "secret_request" && (
          <SecretRequestCard
            environmentId={environmentId}
            item={entry.row.item}
            visibility={entry.row.visibility}
          />
        )
      ) : entry.kind === "plan" ? (
        <>
          <ProposedPlanCard
            planMarkdown={entry.markdown}
            threadRef={entry.thread}
            environmentId={environmentId}
            cwd={entry.child.worktreePath ?? project?.workspaceRoot}
            workspaceRoot={entry.child.worktreePath ?? project?.workspaceRoot}
          />
          <div className="flex gap-2">
            <Input
              aria-label={gt`Request changes`}
              placeholder={gt`Request changes`}
              disabled={busy || !canOperate}
              value={feedback}
              onChange={(event) => setFeedback(event.target.value)}
            />
            <Button
              disabled={busy || !canOperate}
              onClick={async () => {
                if (busy || !canOperate) return;
                setBusy(true);
                const result = await start(childPlanResponse(entry, newMessageId(), feedback));
                if (result._tag === "Failure") setBusy(false);
              }}
            >
              {feedback.trim() ? gt({ context: "verb, sends the message" })`Send` : gt`Approve`}
            </Button>
          </div>
        </>
      ) : (
        <QuestionCard
          compact={entry.kind === "question"}
          environmentId={environmentId}
          projectId={entry.child.projectId}
          item={{ threadId, prompt: entry.prompt }}
          canOperate={canOperate}
        />
      )}
    </section>
  );
}

export function childDockId(ref: ScopedThreadRef) {
  return "child-requests-" + threadKey(ref);
}

export function ChildThreadApprovals({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const requests = useAtomValue(childThreadRequestsAtom(threadRef));
  if (!threadRef || requests.length === 0) return null;
  return (
    <div
      id={childDockId(threadRef)}
      tabIndex={-1}
      className="mb-2 flex max-h-80 flex-col gap-2 overflow-auto"
    >
      {requests.map((entry) => (
        <ChildResponse key={childRequestKey(entry)} entry={entry} />
      ))}
    </div>
  );
}
