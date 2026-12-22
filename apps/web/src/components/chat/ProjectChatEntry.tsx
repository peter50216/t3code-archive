import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope, type ScopedProjectRef } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { useState } from "react";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { newThreadId } from "~/lib/utils";
import { useDestinationThreadShells } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { useProjectChatDefaults } from "./ProjectChatSettingsDialog";

export function ProjectChatEntry({
  project,
  draftId,
}: {
  project: ScopedProjectRef;
  draftId: DraftId;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const enabled =
    environments.find((e) => e.environmentId === project.environmentId)?.serverConfig?.environment
      .capabilities.projectChat === true;
  const canOperate = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  const create = useOrchestrationCommand(threadEnvironment.create);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const { preferred } = useProjectChatDefaults(project);
  const chat = useDestinationThreadShells(enabled).find(
    (t) =>
      t.environmentId === project.environmentId &&
      t.projectId === project.projectId &&
      t.projectChat &&
      !t.archivedAt,
  );
  if (!enabled) return null;
  if (chat) {
    return (
      <Button
        size="sm-touch"
        variant="secondary"
        render={
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(scopeThreadRef(chat.environmentId, chat.id))}
          />
        }
      >
        <MessagesSquareIcon aria-hidden />
        <T>Project chat</T>
      </Button>
    );
  }
  if (!canOperate) return null;
  const start = async () => {
    if (!preferred || creating) return;
    const draft = useComposerDraftStore.getState().getDraftSession(draftId);
    if (draft?.environmentId !== project.environmentId || draft.projectId !== project.projectId)
      return;
    setCreating(true);
    const threadId = newThreadId();
    const result = await create({
      environmentId: project.environmentId,
      input: {
        threadId,
        projectId: project.projectId,
        title: gt`Project chat`,
        projectChat: {},
        modelSelection: preferred,
        runtimeMode: draft.runtimeMode,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      },
    });
    setCreating(false);
    if (result._tag !== "Success") return;
    const ref = scopeThreadRef(project.environmentId, threadId);
    const store = useComposerDraftStore.getState();
    const prompt = store.getComposerDraft(draftId)?.prompt;
    if (prompt) store.setPrompt(ref, prompt);
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
    });
  };
  return (
    <Button
      size="sm-touch"
      variant="outline"
      disabled={!preferred || creating}
      onClick={() => void start()}
    >
      <MessagesSquareIcon aria-hidden />
      <T>Start project chat</T>
    </Button>
  );
}
