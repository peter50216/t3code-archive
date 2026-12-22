import {
  DEFAULT_MODEL_BY_PROVIDER,
  defaultInstanceIdForDriver,
  resolveReportedProviderEnabled,
  type ModelSelection,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

interface SelectionEntry extends Pick<
  ServerProvider,
  "instanceId" | "enabled" | "status" | "models"
> {
  readonly driverKind: ServerProvider["driver"];
  readonly isDefault: boolean;
  readonly isAvailable: boolean;
  readonly snapshot: ServerProvider;
}

export type ProviderReadinessSnapshot = Pick<
  ServerProvider,
  "status" | "installed" | "auth" | "models" | "subProviders" | "modelsRetained"
>;

/** A warning still offers the models of sub-providers that report no problem of their own. */
export function isProviderSnapshotHealthy(snapshot: ProviderReadinessSnapshot): boolean {
  if (snapshot.status === "ready") return true;
  if (snapshot.status !== "warning") return false;
  const usable = new Set(
    snapshot.subProviders?.flatMap((subProvider) =>
      subProvider.unavailableReason === undefined ? [subProvider.name] : [],
    ),
  );
  return snapshot.models.some(
    (model) => model.subProvider !== undefined && usable.has(model.subProvider),
  );
}

/** Picker order: each driver's default instance first, then its custom instances. */
export function sortProviderInstanceEntries<
  T extends Pick<SelectionEntry, "driverKind" | "isDefault">,
>(entries: ReadonlyArray<T>): ReadonlyArray<T> {
  const byKind = new Map<ServerProvider["driver"], T[]>();
  for (const entry of entries) {
    const bucket = byKind.get(entry.driverKind);
    if (bucket) {
      bucket.push(entry);
    } else {
      byKind.set(entry.driverKind, [entry]);
    }
  }
  const sorted: T[] = [];
  for (const bucket of byKind.values()) {
    const defaults = bucket.filter((entry) => entry.isDefault);
    const customs = bucket.filter((entry) => !entry.isDefault);
    sorted.push(...defaults, ...customs);
  }
  return sorted;
}

export function getDefaultProviderInstanceModel(
  providers: ReadonlyArray<ServerProvider>,
  instanceId: ProviderInstanceId,
): string | undefined {
  const entry = providers.find((provider) => provider.instanceId === instanceId);
  if (!entry) return undefined;
  return (
    entry.models.find((model) => model.isDefault && !model.isCustom)?.slug ??
    entry.models.find((model) => !model.isCustom)?.slug ??
    entry.models[0]?.slug ??
    DEFAULT_MODEL_BY_PROVIDER[entry.driver]
  );
}

const isSelectableProviderInstanceEntry = (entry: SelectionEntry): boolean =>
  entry.enabled && entry.isAvailable;

export function resolveSelectableProviderInstanceEntry<T extends SelectionEntry>(
  entries: ReadonlyArray<T>,
  instanceId: ProviderInstanceId | undefined,
): T | undefined {
  if (instanceId !== undefined) {
    const requested = entries.find((entry) => entry.instanceId === instanceId);
    if (requested && isSelectableProviderInstanceEntry(requested)) {
      return requested;
    }
  }
  return (
    entries.find(
      (entry) =>
        isSelectableProviderInstanceEntry(entry) &&
        isProviderSnapshotHealthy({
          ...entry.snapshot,
          status: entry.status,
          models: entry.models,
        }),
    ) ??
    entries.find((entry) => isSelectableProviderInstanceEntry(entry) && entry.status !== "error")
  );
}

export function resolveProjectDefaultProviderModelSelection(
  providers: ReadonlyArray<ServerProvider>,
  settings: ServerSettings,
  projectId: ProjectId | null,
): ModelSelection | null {
  const entries = sortProviderInstanceEntries(
    providers.map((snapshot) => ({
      snapshot,
      driverKind: snapshot.driver,
      instanceId: snapshot.instanceId,
      enabled: resolveReportedProviderEnabled(settings, projectId, snapshot),
      status: snapshot.status,
      models: snapshot.models,
      isAvailable: snapshot.availability !== "unavailable",
      isDefault: snapshot.instanceId === defaultInstanceIdForDriver(snapshot.driver),
    })),
  );
  const entry =
    resolveSelectableProviderInstanceEntry(
      entries.filter((candidate) => candidate.driverKind === entries[0]?.driverKind),
      undefined,
    ) ?? resolveSelectableProviderInstanceEntry(entries, undefined);
  const model = entry ? getDefaultProviderInstanceModel(providers, entry.instanceId) : undefined;
  return entry && model ? { instanceId: entry.instanceId, model } : null;
}
