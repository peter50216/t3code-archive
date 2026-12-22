import { useNavigate } from "@tanstack/react-router";
import { projectChatDefaults } from "@t3tools/shared/usageLimits";
import { useState } from "react";
import { T, useGT } from "gt-react";
import { ArrowDownUpIcon } from "lucide-react";
import type {
  ModelSelection,
  ProjectChatSettings,
  ScopedProjectRef,
  ServerProvider,
  ServerSettings,
  ProjectId,
} from "@t3tools/contracts";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "~/providerInstances";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

export function projectChatModelChoices(
  providers: readonly ServerProvider[],
  settings: ServerSettings,
  projectId: ProjectId | null,
) {
  return providerInstanceEntriesFor(providers, settings, projectId)
    .filter((entry) => entry.enabled && entry.installed && entry.isAvailable)
    .flatMap((entry) =>
      entry.models.map((model) => ({
        selection: [settings.defaultModelSelection, settings.fallbackModelSelection].find(
          (saved) => saved?.instanceId === entry.instanceId && saved.model === model.slug,
        ) ?? { instanceId: entry.instanceId, model: model.slug },
        key: JSON.stringify([entry.instanceId, model.slug]),
        name: model.name,
        provider: entry.displayName,
        effort: model.capabilities?.optionDescriptors?.find(
          (option) =>
            option.type === "select" &&
            (option.role === "reasoning" ||
              ["effort", "reasoningEffort", "thinkingLevel", "thought_level"].includes(option.id)),
        ),
      })),
    );
}

export function useProjectChatDefaults(project: ScopedProjectRef) {
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(project.environmentId) ?? [];
  const settings = useEnvironmentSettings(project.environmentId);
  const defaults = projectChatDefaults(settings, providers, project.projectId);
  return {
    providers,
    settings,
    preferred:
      defaults.primaryModel ??
      resolveProjectDefaultProviderModelSelection(providers, settings, project.projectId),
    backup: defaults.fallbackModel,
  };
}

export function ProjectChatModelField({
  models,
  label,
  inherit,
  value,
  onChange,
}: {
  models: ReturnType<typeof projectChatModelChoices>;
  label: string;
  inherit: string;
  value: ModelSelection | undefined;
  onChange: (value: ModelSelection | undefined) => void;
}) {
  const gt = useGT();
  const selected = models.find(
    (m) => m.selection.instanceId === value?.instanceId && m.selection.model === value.model,
  );
  const effort = selected?.effort;
  const effortValue = value?.options?.find((option) => option.id === effort?.id)?.value;
  return (
    <div className="min-w-0 space-y-1">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Select
          value={selected?.key ?? (value ? "missing" : "")}
          onValueChange={(key) => {
            if (key === "") onChange(undefined);
            const next = models.find((m) => m.key === key);
            if (next) onChange(next.selection);
          }}
        >
          <SelectTrigger aria-label={label} size="sm">
            <SelectValue>{selected?.name ?? value?.model ?? inherit}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="start" alignItemWithTrigger={false}>
            <SelectItem value="">{inherit}</SelectItem>
            {models.map((m) => (
              <SelectItem key={m.key} value={m.key} label={m.name}>
                {m.name} <span className="text-muted-foreground">{m.provider}</span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        {value && effort?.type === "select" && effort.options.length > 0 && (
          <Select
            value={typeof effortValue === "string" ? effortValue : ""}
            onValueChange={(next) => {
              if (next === null) return;
              const options = value.options?.filter((entry) => entry.id !== effort.id) ?? [];
              if (next) options.push({ id: effort.id, value: next });
              onChange({ ...value, options });
            }}
          >
            <SelectTrigger aria-label={label + " · " + effort.label} size="sm">
              <SelectValue>
                {effort.options.find((entry) => entry.id === effortValue)?.label ?? gt`Default`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="">{gt`Default`}</SelectItem>
              {effort.options.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )}
      </div>
    </div>
  );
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
    detach: () => Promise<boolean>;
  };
  close: () => void;
  save: (selection: ModelSelection, settings: ProjectChatSettings) => Promise<boolean>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { providers, settings, preferred, backup } = useProjectChatDefaults(project);
  const models = projectChatModelChoices(providers, settings, project.projectId);
  const [primary, setPrimary] = useState(current.settings.primaryModel);
  const [fallback, setFallback] = useState(current.settings.fallbackModel);
  const [worker, setWorker] = useState(current.settings.workerModel);
  const [review, setReview] = useState(current.settings.reviewModel);
  const coordinator = primary ?? preferred ?? current.selection;
  const inherit = (model?: ModelSelection) =>
    model ? gt`Use global default (${{ model: model.model }})` : gt`Use global default`;
  const [focus, setFocus] = useState(current.settings.focus ?? "");
  const [saving, setSaving] = useState(false);
  const [confirmDetach, setConfirmDetach] = useState(false);
  const detach = async () => {
    if (saving) return;
    setSaving(true);
    if (await current.detach()) close();
    setSaving(false);
  };
  const submit = async () => {
    if (saving) return;
    setSaving(true);
    const ok = await save(coordinator, {
      ...(primary ? { primaryModel: primary } : {}),
      ...(current.settings.pinnedThreadIds
        ? { pinnedThreadIds: current.settings.pinnedThreadIds }
        : {}),
      ...(focus.trim() ? { focus: focus.trim() } : {}),
      ...(fallback ? { fallbackModel: fallback } : {}),
      ...(worker ? { workerModel: worker } : {}),
      ...(review ? { reviewModel: review } : {}),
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
      {confirmDetach ? (
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{gt`Use as a regular thread`}</DialogTitle>
            <DialogDescription>
              <T>
                This removes the project shortcut, pins and role settings. Messages and worker
                threads stay available.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="max-sm:flex-row max-sm:flex-wrap max-sm:justify-end max-sm:mb-[env(safe-area-inset-bottom)]">
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => setConfirmDetach(false)}
            >{gt`Cancel`}</Button>
            <Button
              variant="destructive"
              disabled={saving}
              onClick={() => void detach()}
            >{gt`Use as a regular thread`}</Button>
          </DialogFooter>
        </DialogPopup>
      ) : (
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
              <div className="space-y-3">
                <ProjectChatModelField
                  models={models}
                  label={gt`Project chat`}
                  inherit={inherit(preferred ?? current.selection)}
                  value={primary}
                  onChange={setPrimary}
                />
                <div className="flex items-end justify-between gap-2">
                  <ProjectChatModelField
                    models={models}
                    label={gt`When the quota runs out`}
                    inherit={inherit(backup)}
                    value={fallback}
                    onChange={setFallback}
                  />
                  {fallback && primary && (
                    <Button
                      size="icon"
                      variant="outline"
                      aria-label={gt`Swap models`}
                      title={gt`Swap models`}
                      onClick={() => {
                        setPrimary(fallback);
                        setFallback(primary);
                      }}
                    >
                      <ArrowDownUpIcon />
                    </Button>
                  )}
                </div>
                <ProjectChatModelField
                  models={models}
                  label={gt`Worker`}
                  inherit={inherit(settings.projectChatWorkerModel ?? coordinator)}
                  value={worker}
                  onChange={setWorker}
                />
                <ProjectChatModelField
                  models={models}
                  label={gt`Review`}
                  inherit={inherit(settings.projectChatReviewModel ?? coordinator)}
                  value={review}
                  onChange={setReview}
                />
              </div>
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
              <Button
                size="sm-touch"
                variant="ghost-muted"
                disabled={saving}
                onClick={() => setConfirmDetach(true)}
              >
                <T>Use as a regular thread</T>
              </Button>
            </div>
          </DialogPanel>
          <DialogFooter className="max-sm:flex-row max-sm:flex-wrap max-sm:justify-end max-sm:mb-[env(safe-area-inset-bottom)]">
            <Button variant="outline" disabled={saving} onClick={close}>{gt`Cancel`}</Button>
            <Button disabled={saving} onClick={() => void submit()}>
              {gt`Save`}
            </Button>
          </DialogFooter>
        </DialogPopup>
      )}
    </Dialog>
  );
}
