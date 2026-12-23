import { ProposedPlanCard } from "./Timeline.tsx";
import { useState } from "react";
import {
  childRequestKey,
  childPlanResponse,
  type ChildThreadApproval,
  type ChildThreadRequest,
} from "@t3tools/client-runtime/state/thread-requests";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { appAtomRegistry } from "../../state/registry.ts";
import { randomUUID } from "../../platform/native.ts";
import { Button } from "../../ui/Button.tsx";
import { SecretRequestCard } from "./AgentRequestCards.tsx";
import { PendingApprovalCard, PendingUserInputCard, RequestField } from "./RequestCards.tsx";
import { useAtomValue } from "@effect/atom-react";
import { MessageId, AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import {
  projectAtomOrNone,
  threadEnvironment,
  childThreadRequestsAtom,
} from "../../state/threads.ts";
import { useTheme } from "../../ui/theme.ts";

function ChildApproval(props: { readonly entry: ChildThreadApproval }) {
  const theme = useTheme();
  const m = useMessages();
  const { entry } = props;
  const canOperate = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  return (
    <View layout={{ gap: 6 }}>
      <Text fontSize={13} fontWeight="bold" color={theme.foreground} layout={{ paddingLeft: 4 }}>
        {m(msg`Approval from ${{ title: entry.title }}`)}
      </Text>
      <PendingApprovalCard
        threadRef={entry.thread}
        approval={entry.approval}
        canOperate={canOperate}
      />
    </View>
  );
}

function ChildResponse({ entry }: { entry: ChildThreadRequest }) {
  const theme = useTheme();
  const m = useMessages();
  const canOperate = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const project = useAtomValue(
    projectAtomOrNone(
      entry.thread.environmentId,
      entry.kind === "plan" ? entry.child.projectId : null,
    ),
  );
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  if (entry.kind === "approval") return <ChildApproval entry={entry} />;
  return (
    <View layout={{ gap: 6 }}>
      <Text fontSize={13} fontWeight="bold" color={theme.foreground}>
        {entry.title}
      </Text>
      {entry.kind === "secret" ? (
        <SecretRequestCard environmentId={entry.thread.environmentId} projectedItem={entry.row} />
      ) : entry.kind === "plan" ? (
        <>
          <ProposedPlanCard
            threadRef={entry.thread}
            workspaceRoot={entry.child.worktreePath ?? project?.workspaceRoot ?? null}
            planId={entry.requestId}
            markdown={entry.markdown}
          />
          <RequestField
            placeholder={m(msg("Request changes"))}
            editable={!busy && canOperate}
            onChange={setFeedback}
          />
          <Button
            label={feedback.trim() ? m(msg("Send")) : m(msg("Approve"))}
            disabled={busy || !canOperate}
            onPress={async () => {
              if (busy || !canOperate) return;
              setBusy(true);
              const result = await runAtomCommand(
                appAtomRegistry,
                threadEnvironment.startTurn,
                childPlanResponse(entry, MessageId.make(randomUUID()), feedback),
              );
              if (result._tag === "Failure") setBusy(false);
            }}
          />
        </>
      ) : (
        <PendingUserInputCard
          threadRef={entry.thread}
          request={entry.prompt}
          canOperate={canOperate}
          onStop={null}
          composerShowsStop={false}
        />
      )}
    </View>
  );
}

export function ChildThreadApprovals(props: { readonly threadRef: ScopedThreadRef }) {
  const requests = useAtomValue(childThreadRequestsAtom(props.threadRef));
  if (requests.length === 0) return null;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      isNestedScrollingEnabled
      layout={{ maxHeight: 280 }}
    >
      <ScrollViewContent layout={{ gap: 10 }}>
        {requests.map((entry) => (
          <ChildResponse key={childRequestKey(entry)} entry={entry} />
        ))}
      </ScrollViewContent>
    </ScrollView>
  );
}
