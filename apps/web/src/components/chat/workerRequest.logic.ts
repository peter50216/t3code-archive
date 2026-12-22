import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";

export function isBlockingWorker(worker: OrchestrationV2ThreadShell) {
  return worker.pendingRuntimeRequest?.blocking !== false && subagentRequest(worker) !== null;
}
