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
import { ProjectChatSettingsDialog } from "./ProjectChatSettingsDialog";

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
  const [open, setOpen] = useState(false);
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
  return (
    <>
      <Button size="sm-touch" variant="outline" onClick={() => setOpen(true)}>
        <MessagesSquareIcon aria-hidden />
        <T>Start project chat</T>
      </Button>
      {open && (
        <ProjectChatSettingsDialog
          project={project}
          close={() => setOpen(false)}
          save={async (modelSelection, projectChat) => {
            const draft = useComposerDraftStore.getState().getDraftSession(draftId);
            if (
              draft?.environmentId !== project.environmentId ||
              draft.projectId !== project.projectId
            )
              return false;
            const threadId = newThreadId();
            const result = await create({
              environmentId: project.environmentId,
              input: {
                threadId,
                projectId: project.projectId,
                title: gt`Project chat`,
                projectChat,
                modelSelection,
                runtimeMode: draft.runtimeMode,
                interactionMode: "default",
                branch: null,
                worktreePath: null,
              },
            });
            if (result._tag !== "Success") return false;
            await navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(scopeThreadRef(project.environmentId, threadId)),
            });
            return true;
          }}
        />
      )}
    </>
  );
}
