import {
  childRequestKey,
  childPlanResponse,
  type ChildThreadApproval,
  type ChildThreadRequest,
} from "@t3tools/client-runtime/state/thread-requests";
import { useThreadRequests } from "../../state/use-selected-thread-requests";
import { Button } from "../../components/ui/Button";
import { uuidv4 } from "../../lib/uuid";
import { useProject } from "../../state/entities";
import { PendingUserInputCard, QuestionText } from "./PendingUserInputCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { useAtomValue } from "@effect/atom-react";
import { MessageId, AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { T, useGT, Var } from "gt-react-native";
import { useState } from "react";
import { useEnvironmentScope } from "../../state/session";
import { ScrollView, TextInput, View } from "react-native";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  type DerivedValue,
} from "react-native-reanimated";
import { AppText } from "../../components/ui/AppText";
import { childThreadRequestsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { PendingApprovalCard } from "./PendingApprovalCard";

function ChildApproval({ entry }: { entry: ChildThreadApproval }) {
  const gt = useGT();
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <View className="mx-3.5 my-2 gap-2">
      <AppText className="font-t3-bold text-sm text-foreground">
        <T>
          Approval from <Var>{entry.title}</Var>
        </T>
      </AppText>
      <PendingApprovalCard
        environmentId={entry.thread.environmentId}
        canOperateThread={canRespond}
        approval={entry.approval}
        respondingApprovalId={responding ? entry.approval.requestId : null}
        onRespond={async (requestId, decision) => {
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
              failure instanceof Error ? failure.message : gt`Failed to submit approval decision.`,
            );
          }
          setResponding(false);
          return result;
        }}
      />
      {error !== null ? (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="font-sans text-sm text-danger-foreground"
        >
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

function ChildInput({
  entry,
  maxHeight,
  workspaceRoot,
  canOperate,
}: {
  entry: Extract<ChildThreadRequest, { prompt: unknown }>;
  maxHeight: DerivedValue<number>;
  canOperate: boolean;
  workspaceRoot: string | null;
}) {
  const actions = useThreadRequests(entry.child, { approvals: [], userInputs: [entry.prompt] });
  const [collapsed, setCollapsed] = useState(false);
  const progress = useSharedValue(1);
  const coverage = useSharedValue(0);
  return (
    <PendingUserInputCard
      inline
      environmentId={entry.thread.environmentId}
      threadId={entry.thread.threadId}
      workspaceRoot={workspaceRoot}
      canOperateThread={canOperate}
      pendingUserInput={entry.prompt}
      maxHeight={maxHeight}
      collapsed={collapsed}
      onToggleCollapsed={() => setCollapsed(!collapsed)}
      cardProgress={progress}
      cardCoverage={coverage}
      drafts={actions.activePendingUserInputDrafts}
      answers={actions.activePendingUserInputAnswers}
      respondingUserInputId={actions.respondingUserInputId}
      onSelectOption={actions.onSelectUserInputOption}
      onChangeCustomAnswer={actions.onChangeUserInputCustomAnswer}
      onSubmit={actions.onSubmitUserInput}
      onDismiss={actions.onDismissUserInput}
    />
  );
}

function ChildResponse({
  entry,
  maxHeight,
}: {
  entry: ChildThreadRequest;
  maxHeight: DerivedValue<number>;
}) {
  const canOperate = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const project = useProject({
    environmentId: entry.thread.environmentId,
    projectId: entry.child.projectId,
  });
  const workspaceRoot = entry.child.worktreePath ?? project?.workspaceRoot ?? null;
  const start = useAtomCommand(threadEnvironment.startTurn);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const gt = useGT();
  if (entry.kind === "approval") return <ChildApproval entry={entry} />;
  return (
    <View className="mx-3.5 my-2 gap-2">
      <AppText className="font-t3-bold text-sm text-foreground">{entry.title}</AppText>
      {entry.kind === "secret" ? (
        <SecretRequestCard
          environmentId={entry.thread.environmentId}
          projectedItem={entry.row}
          iconColor="gray"
        />
      ) : entry.kind === "plan" ? (
        <>
          <ProposedPlanCard
            environmentId={entry.thread.environmentId}
            workspaceRoot={workspaceRoot}
            markdown={entry.markdown}
            renderMarkdown={(text) => (
              <QuestionText
                markdown={text}
                environmentId={entry.thread.environmentId}
                threadId={entry.thread.threadId}
                workspaceRoot={workspaceRoot}
                setDirection={undefined}
              />
            )}
          />
          <TextInput
            className="text-foreground"
            placeholder={gt`Request changes`}
            editable={canOperate && !busy}
            value={feedback}
            onChangeText={setFeedback}
          />
          <Button
            disabled={busy || !canOperate}
            label={feedback.trim() ? gt({ context: "verb, sends the message" })`Send` : gt`Approve`}
            onPress={async () => {
              if (busy || !canOperate) return;
              setBusy(true);
              const result = await start(
                childPlanResponse(entry, MessageId.make(uuidv4()), feedback),
              );
              if (result._tag === "Failure") setBusy(false);
            }}
          />
        </>
      ) : (
        <ChildInput
          workspaceRoot={workspaceRoot}
          entry={entry}
          maxHeight={maxHeight}
          canOperate={canOperate}
        />
      )}
    </View>
  );
}

export function ChildThreadApprovals({
  threadRef,
  maxHeight,
}: {
  threadRef: ScopedThreadRef | null;
  maxHeight: DerivedValue<number>;
}) {
  const requests = useAtomValue(childThreadRequestsAtom(threadRef));
  const heightStyle = useAnimatedStyle(() => ({ maxHeight: Math.min(320, maxHeight.value / 2) }));
  if (requests.length === 0) return null;
  return (
    <Animated.View style={heightStyle} className="overflow-hidden">
      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={{ flexShrink: 1 }}>
        {requests.map((entry) => (
          <ChildResponse key={childRequestKey(entry)} entry={entry} maxHeight={maxHeight} />
        ))}
      </ScrollView>
    </Animated.View>
  );
}
