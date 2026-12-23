import { useNavigate } from "@tanstack/react-router";
import { resolveProjectRoleModels } from "@t3tools/shared/usageLimits";
import { projectEnvironment } from "~/state/projects";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { ProjectRoleModelsEditor } from "../settings/ProjectRoleModelsEditor";
import {
  changeRoles,
  legacyRoles,
  withProjectRoles,
  type RoleChanges,
} from "../settings/projectRoleModels";
import { useState } from "react";
import { T, useGT } from "gt-react";
import type { ModelSelection, ProjectChatSettings, ScopedProjectRef } from "@t3tools/contracts";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";

export function useProjectChatDefaults(project: ScopedProjectRef) {
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(project.environmentId) ?? [];
  const settings = useEnvironmentSettings(project.environmentId);
  const preferred = resolveProjectRoleModels({
    settings,
    providers,
    projectId: project.projectId,
    role: "primary",
  })[0];
  return { providers, settings, preferred };
}

export function ProjectChatSettingsDialog({
  project,
  current,
  close,
  save,
}: {
  project: ScopedProjectRef;
  current: {
    selection: ModelSelection;
    settings: ProjectChatSettings;
  };
  close: () => void;
  save: (selection: ModelSelection, settings: ProjectChatSettings) => Promise<boolean>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { providers, settings } = useProjectChatDefaults(project);
  const updateProject = useOrchestrationCommand(projectEnvironment.update);
  const [changes, setChanges] = useState<RoleChanges>({});
  const saved = settings.projectSettingsOverrides[project.projectId]?.projectRoleModels;
  const legacy = legacyRoles(current.settings);
  const value = changeRoles({ ...legacy, ...saved }, changes);
  const [focus, setFocus] = useState(current.settings.focus ?? "");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (saving) return;
    setSaving(true);
    const patch: RoleChanges = { ...changes };
    for (const role of ["primary", "worker", "review"] as const) {
      if (!saved?.[role] && legacy[role] && patch[role] === undefined) patch[role] = legacy[role];
    }
    if (Object.keys(patch).length) {
      const result = await updateProject({
        environmentId: project.environmentId,
        input: { projectId: project.projectId, projectRoleModels: patch },
      });
      if (result._tag !== "Success") {
        setSaving(false);
        return;
      }
    }
    const coordinator =
      changes.primary === undefined
        ? current.selection
        : (resolveProjectRoleModels({
            settings: withProjectRoles(settings, project.projectId, value),
            providers,
            projectId: project.projectId,
            role: "primary",
          })[0] ?? current.selection);
    const ok = await save(coordinator, {
      ...(current.settings.pinnedThreadIds
        ? { pinnedThreadIds: current.settings.pinnedThreadIds }
        : {}),
      ...(focus.trim() ? { focus: focus.trim() } : {}),
    });
    setSaving(false);
    if (ok) close();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Project chat settings`}</DialogTitle>
          <DialogDescription>
            <T>
              Talk here and send work to other threads. Results appear without starting another
              turn.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div inert={saving}>
            <div className="space-y-4">
              <label className="block space-y-1.5 text-sm">
                <span>
                  <T>Project focus</T>
                </span>
                <Textarea
                  value={focus}
                  onChange={(event) => setFocus(event.target.value)}
                  maxLength={800}
                  placeholder={gt`What should this project keep in mind?`}
                />
              </label>
              <ProjectRoleModelsEditor
                providers={providers}
                settings={settings}
                projectId={project.projectId}
                value={value}
                onChange={(role, list) => setChanges((previous) => ({ ...previous, [role]: list }))}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                <T>
                  After an hour away, the next message starts a fresh session with a brief handoff.
                  Your conversation stays here.
                </T>
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 border-t pt-3">
              <Button
                size="sm-touch"
                variant="outline"
                disabled={saving}
                onClick={() => {
                  close();
                  void navigate({
                    to: "/settings/threads",
                    search: { machine: project.environmentId },
                    hash: "project-chat-models",
                  });
                }}
              >{gt`Project chat defaults`}</Button>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter className="max-sm:flex-row max-sm:flex-wrap max-sm:justify-end max-sm:mb-[env(safe-area-inset-bottom)]">
          <Button variant="outline" disabled={saving} onClick={close}>{gt`Cancel`}</Button>
          <Button disabled={saving} onClick={() => void submit()}>
            {gt`Save`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
