import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  isStaffProjectId,
  type ScopedThreadRef,
  type ScopedProjectRef,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { newThreadId } from "~/lib/utils";
import { useDestinationThreadShells, useProject } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { SidebarMenuButton } from "../ui/sidebar";
import { Button } from "../ui/button";
import { useProjectChatDefaults } from "./ProjectChatSettingsDialog";

export function ProjectChatEntry({
  project,
  draftId,
  chatId,
}: {
  project: ScopedProjectRef;
  draftId?: DraftId;
  chatId?: ThreadId | null;
}) {
  const { environments } = useEnvironments();
  const enabled =
    environments.find((e) => e.environmentId === project.environmentId)?.serverConfig?.environment
      .capabilities.projectChat === true;
  const threads = useDestinationThreadShells(enabled && chatId === undefined);
  const existing =
    chatId === undefined
      ? threads.find(
          (t) =>
            t.environmentId === project.environmentId &&
            t.projectId === project.projectId &&
            t.projectChat &&
            !t.archivedAt,
        )?.id
      : chatId;
  if (existing) {
    return (
      <Button
        size="sm-touch"
        variant="secondary"
        render={
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(scopeThreadRef(project.environmentId, existing))}
          />
        }
      >
        <MessagesSquareIcon aria-hidden />
        <T>Project chat</T>
      </Button>
    );
  }
  return enabled ? <StartProjectChat project={project} draftId={draftId} /> : null;
}

export function StartProjectChat({
  children,
  navigateToThread,
  project,
  draftId,
}: {
  project: ScopedProjectRef;
  draftId: DraftId | undefined;
  children?: ReactNode;
  navigateToThread?: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const projectName = useProject(project)?.title.trim();
  const canOperate = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  const create = useOrchestrationCommand(threadEnvironment.create);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const { preferred, settings } = useProjectChatDefaults(project);
  if (!canOperate) return null;
  const start = async () => {
    if (!preferred || creating) return;
    const draft = draftId ? useComposerDraftStore.getState().getDraftSession(draftId) : null;
    if (
      draftId &&
      (draft?.environmentId !== project.environmentId || draft.projectId !== project.projectId)
    )
      return;
    setCreating(true);
    const threadId = newThreadId();
    const result = await create({
      environmentId: project.environmentId,
      input: {
        threadId,
        projectId: project.projectId,
        title:
          projectName && isStaffProjectId(project.projectId)
            ? projectName
            : projectName
              ? gt`${{ projectName }} · Project chat`
              : gt`Project chat`,
        projectChat: {},
        modelSelection: preferred,
        runtimeMode:
          draft?.runtimeMode ??
          resolveProjectSettings(settings, project.projectId).settings.defaultRuntimeMode,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      },
    });
    setCreating(false);
    if (result._tag !== "Success") return;
    const ref = scopeThreadRef(project.environmentId, threadId);
    const store = useComposerDraftStore.getState();
    const prompt = draftId && store.getComposerDraft(draftId)?.prompt;
    if (prompt) store.setPrompt(ref, prompt);
    if (navigateToThread) {
      navigateToThread(ref);
      return;
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
    });
  };
  if (children)
    return (
      <SidebarMenuButton disabled={!preferred || creating} onClick={() => void start()}>
        {children}
      </SidebarMenuButton>
    );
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
