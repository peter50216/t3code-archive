import {
  ProjectModelRole,
  type ModelSelection,
  type ProjectId,
  type ProjectRoleModels,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { resolveProjectRoleModels } from "@t3tools/shared/usageLimits";
import { T, useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { clearLegacyModels, globalRoles, withProjectRoles } from "./projectRoleModels";

function projectChatModelChoices(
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

function ModelEffort({
  selected,
  value,
  onChange,
}: {
  selected: ReturnType<typeof projectChatModelChoices>[number] | undefined;
  value: ModelSelection;
  onChange: (value: ModelSelection) => void;
}) {
  const gt = useGT();
  const label = selected?.name ?? value.model;
  const effort = selected?.effort;
  const effortValue = value.options?.find((option) => option.id === effort?.id)?.value;
  if (effort?.type !== "select" || !effort.options.length) return null;
  return (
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
  );
}

export function ProjectRoleModelsEditor({
  providers,
  settings,
  projectId,
  value,
  onChange,
}: {
  providers: readonly ServerProvider[];
  settings: ServerSettings;
  projectId: ProjectId | null;
  value: ProjectRoleModels;
  onChange: (role: ProjectModelRole, models: readonly ModelSelection[] | null) => void;
}) {
  const gt = useGT();
  const labels = {
    primary: gt`Project chat`,
    worker: gt`Worker`,
    implementation: gt`Implementation`,
    research: gt`Research`,
    review: gt`Review`,
    design: gt`Design`,
    test: gt`Test`,
    general: gt`General`,
  };
  const choices = projectChatModelChoices(providers, settings, projectId);
  const byKey = new Map(choices.map((choice) => [choice.key, choice]));
  const global = projectId === null ? value : globalRoles(settings, providers);
  const effectiveSettings =
    projectId === null
      ? { ...settings, ...clearLegacyModels, projectRoleModels: value }
      : withProjectRoles(
          { ...settings, ...clearLegacyModels, projectRoleModels: global },
          projectId,
          value,
        );
  return (
    <div className="min-w-0 text-sm">
      <p className="mb-2 text-xs text-muted-foreground">
        <T>Models are tried in order. Edit an inherited list to override it.</T>
      </p>
      {ProjectModelRole.literals.map((role) => {
        const models = resolveProjectRoleModels({
          settings: effectiveSettings,
          projectId,
          providers,
          role,
        });
        const source = value[role]
          ? null
          : global[role] === models
            ? gt`Global default`
            : models === value.worker
              ? gt`Worker`
              : models === global.worker
                ? gt`Global worker`
                : models === value.primary
                  ? gt`Project chat`
                  : models === global.primary
                    ? gt`Global project chat`
                    : null;
        const entries = models.map((model) => {
          const key = JSON.stringify([model.instanceId, model.model]);
          const choice = byKey.get(key);
          return { model, key, choice, name: choice?.name ?? model.model };
        });
        const available = choices.filter(
          (choice) => !entries.some((entry) => entry.key === choice.key),
        );
        const update = (list: readonly ModelSelection[]) =>
          onChange(role, list.length ? list : null);
        const move = (index: number, offset: number) => {
          const next = models.slice();
          next.splice(index + offset, 0, ...next.splice(index, 1));
          update(next);
        };
        const summary = entries.map((entry) => entry.name).join(" → ");
        return (
          <div key={role} className="border-t py-1">
            <Collapsible>
              <CollapsibleTrigger className="group/role flex min-h-10 w-full items-center gap-2 text-left">
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-data-[panel-open]/role:rotate-90" />
                <span className="shrink-0 font-medium">{labels[role]}</span>
                <span className="ml-auto min-w-0 text-right text-xs">
                  <span className="block truncate">{summary || gt`No models available`}</span>
                  {!value[role] && (
                    <span className="text-muted-foreground">
                      {source ? gt`Inherited from ${{ source }}` : gt`Automatic`}
                    </span>
                  )}
                </span>
              </CollapsibleTrigger>
              <CollapsiblePanel animate={false}>
                <ol className="space-y-1">
                  {entries.map(({ model, key, choice, name }, index) => (
                    <li
                      key={key}
                      className="flex flex-wrap items-center gap-1 rounded-md bg-muted/40 px-2 py-1"
                    >
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {index + 1}
                      </span>
                      <div className="min-w-20 flex-1 truncate text-xs">
                        {name}
                        <div className="truncate text-muted-foreground">
                          {choice?.provider ?? model.instanceId}
                        </div>
                      </div>
                      <ModelEffort
                        selected={choice}
                        value={model}
                        onChange={(next) => update(models.with(index, next))}
                      />
                      <div className="flex gap-1 max-sm:gap-3">
                        <Button
                          variant="ghost-muted"
                          size="icon-sm"
                          disabled={index === 0}
                          aria-label={gt`Move ${{ name }} up`}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUpIcon />
                        </Button>
                        <Button
                          variant="ghost-muted"
                          size="icon-sm"
                          disabled={index === models.length - 1}
                          aria-label={gt`Move ${{ name }} down`}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDownIcon />
                        </Button>
                        <Button
                          variant="ghost-muted"
                          size="icon-sm"
                          disabled={!value[role] && models.length === 1}
                          aria-label={gt`Remove ${{ name }}`}
                          onClick={() => update(models.toSpliced(index, 1))}
                        >
                          <XIcon />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ol>
                <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Select<string>
                    value={null}
                    disabled={!available.length}
                    onValueChange={(key) => {
                      const choice = key && byKey.get(key);
                      if (choice) update([...models, choice.selection]);
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={gt`Add model for ${{ role: labels[role] }}`}
                    >
                      <SelectValue>{gt`Add model`}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="start" alignItemWithTrigger={false}>
                      {available.map((choice) => (
                        <SelectItem key={choice.key} value={choice.key} label={choice.name}>
                          {choice.name}{" "}
                          <span className="text-muted-foreground">{choice.provider}</span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  {value[role] && (
                    <Button size="sm" variant="ghost-muted" onClick={() => onChange(role, null)}>
                      <RotateCcwIcon />
                      <T>Reset to default</T>
                    </Button>
                  )}
                </div>
              </CollapsiblePanel>
            </Collapsible>
          </div>
        );
      })}
    </div>
  );
}
