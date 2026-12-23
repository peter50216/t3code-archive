import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  type ScopedThreadRef,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT } from "gt-react";
import { type ReactNode, useState } from "react";
import { newThreadId } from "~/lib/utils";
import { useProject } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { SidebarMenuButton } from "../ui/sidebar";
import { useProjectChatDefaults } from "./ProjectChatSettingsDialog";

export function StartProjectChat({
  children,
  navigateToThread,
  project,
}: {
  project: ScopedProjectRef;
  children: ReactNode;
  navigateToThread: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const projectName = useProject(project)?.title.trim();
  const canOperate = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  const create = useOrchestrationCommand(threadEnvironment.create);
  const [creating, setCreating] = useState(false);
  const { preferred, settings } = useProjectChatDefaults(project);
  if (!canOperate) return null;
  const start = async () => {
    if (!preferred || creating) return;
    setCreating(true);
    const threadId = newThreadId();
    const result = await create({
      environmentId: project.environmentId,
      input: {
        threadId,
        projectId: project.projectId,
        title: projectName || gt`Staffs`,
        projectChat: {},
        modelSelection: preferred,
        runtimeMode: resolveProjectSettings(settings, project.projectId).settings
          .defaultRuntimeMode,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      },
    });
    setCreating(false);
    if (result._tag !== "Success") return;
    const ref = scopeThreadRef(project.environmentId, threadId);
    navigateToThread(ref);
  };
  return (
    <SidebarMenuButton aria-disabled={!preferred || creating} onClick={() => void start()}>
      {children}
    </SidebarMenuButton>
  );
}
