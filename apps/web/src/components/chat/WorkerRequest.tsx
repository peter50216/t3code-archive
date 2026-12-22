import { useAtomValue } from "@effect/atom-react";
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T } from "gt-react";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadDetails } from "~/state/threads";
import { buildThreadRouteParams } from "~/threadRoutes";
import { QuestionCard } from "../questions/QuestionsView";
import { ChildApproval } from "./ChildThreadApprovals";

export function WorkerRequest({
  environmentId,
  worker,
}: {
  environmentId: EnvironmentId;
  worker: OrchestrationV2ThreadShell;
}) {
  const ref = scopeThreadRef(environmentId, worker.id);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(ref)}
        className="flex min-w-0 items-center gap-2 px-1 text-sm font-medium hover:underline max-sm:py-1"
      >
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {worker.title}
        </span>
        <span className="shrink-0 text-xs text-primary">
          {subagentRequest(worker) === "approval" ? <T>Open approval</T> : <T>Open question</T>}
        </span>
      </Link>
      {worker.pendingRuntimeRequest && !worker.pendingRuntimeRequest.userOnly && (
        <WorkerResponse thread={ref} worker={worker} canOperate={canOperate} />
      )}
    </section>
  );
}

function WorkerResponse({
  thread,
  worker,
  canOperate,
}: {
  thread: ScopedThreadRef;
  worker: OrchestrationV2ThreadShell;
  canOperate: boolean;
}) {
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(thread));
  const requestId = worker.pendingRuntimeRequest?.id;
  const approval = requests?.approvals.find((item) => item.requestId === requestId);
  if (approval)
    return (
      <ChildApproval key={approval.requestId} entry={{ thread, title: worker.title, approval }} />
    );
  const prompt = requests?.userInputs.find((item) => item.requestId === requestId);
  if (prompt?.responseCapability !== "live") return null;
  return (
    <QuestionCard
      key={JSON.stringify([prompt.requestId, canOperate])}
      environmentId={thread.environmentId}
      projectId={worker.projectId}
      item={{ threadId: thread.threadId, prompt }}
      canOperate={canOperate}
    />
  );
}
