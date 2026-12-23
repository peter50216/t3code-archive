import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { standaloneThreadTitle } from "@t3tools/shared/projectChatTitle";
import { useAtomValue } from "@effect/atom-react";
import {
  type HostStorageSummary,
  percentOf,
  summarizeHostStorage,
} from "@t3tools/client-runtime/host-storage";
import type { EnvironmentId, HostPressureLevel, HostResourcesSnapshot } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { resolveThreadOpenRoute } from "../../lib/sideChatPane";
import { useProjects } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { resolveWorkloadThread } from "./workloadThread.logic";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, plural, part } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { use, useState, useSyncExternalStore } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { textDirection } from "../../textDirection";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { MessageCopyButton } from "./MessageCopyButton";
import { HiddenThreadContext } from "./backgroundThread";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow, type UsageTone } from "./ThreadDetailsUsage";

const IDLE_HOST_RESOURCES_ATOM = Atom.make(
  AsyncResult.initial<HostResourcesSnapshot, never>(),
).pipe(Atom.withLabel("thread-details:machine-load:idle"));

function subscribeDocumentVisibility(onStoreChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onStoreChange);
  return () => document.removeEventListener("visibilitychange", onStoreChange);
}

function readDocumentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

const readServerDocumentVisible = () => true;

const toneOf = (level: HostPressureLevel | undefined): UsageTone =>
  level === "severe" ? "error" : level === "elevated" ? "warning" : null;

function DiskTooltip({
  storage,
  diskPressure,
  pressureFreeBytes,
}: {
  readonly storage: HostStorageSummary;
  readonly diskPressure: HostPressureLevel | undefined;
  readonly pressureFreeBytes: number | null | undefined;
}) {
  const gt = useGT();
  const primaryFree = formatBytes(storage.primary.freeBytes);
  const primaryTotal = formatBytes(storage.primary.totalBytes);
  const diskCount = storage.disks.length;
  const hasWarning = diskPressure === "severe" || diskPressure === "elevated";
  const warningFreeBytes =
    storage.primarySource === "t3"
      ? pressureFreeBytes != null
        ? Math.min(storage.primary.freeBytes, pressureFreeBytes)
        : storage.primary.freeBytes
      : (pressureFreeBytes ?? null);
  const warningFree = warningFreeBytes === null ? null : formatBytes(warningFreeBytes);
  const singleDiskMatchesGauge =
    diskCount === 1 &&
    (storage.primarySource === "disks" ||
      (storage.disks[0]!.totalBytes === storage.primary.totalBytes &&
        storage.disks[0]!.freeBytes === storage.primary.freeBytes));
  const showDiskBreakdown = diskCount > 1 || (diskCount === 1 && !singleDiskMatchesGauge);

  let summaryHeadline: string;
  let summaryDetail: string;
  if (diskCount > 1 && storage.combined !== null) {
    const totalUsed = formatBytes(storage.combined.usedBytes);
    const totalCapacity = formatBytes(storage.combined.totalBytes);
    const totalFree = formatBytes(storage.combined.freeBytes);
    summaryHeadline = gt`${{ free: totalFree }} free across ${plural(
      { count: diskCount },
      {
        one: part`${{ count: diskCount }} disk`,
        other: part`${{ count: diskCount }} disks`,
      },
    )}`;
    summaryDetail = gt`${{ used: totalUsed }} / ${{ total: totalCapacity }} used (${{ percent: storage.combined.usedPercent }}%)`;
  } else if (singleDiskMatchesGauge) {
    summaryHeadline = gt`${{ free: primaryFree }} free of ${{ total: primaryTotal }}`;
    summaryDetail = gt`${{ percent: storage.primary.usedPercent }}% used · 1 disk · ${{ name: storage.disks[0]!.displayName }}`;
  } else {
    summaryHeadline = gt`${{ free: primaryFree }} free of ${{ total: primaryTotal }}`;
    summaryDetail = gt`${{ percent: storage.primary.usedPercent }}% used`;
  }

  return (
    <>
      {diskPressure === "severe" ? (
        <>
          <span className="text-error-foreground">
            {warningFree !== null
              ? gt`Almost out of disk space · ${{ free: warningFree }} free`
              : gt`Almost out of disk space`}
          </span>
          <span className="text-muted-foreground">
            {gt`Agents fail once the disk is full. Free space or remove unused worktrees.`}
          </span>
        </>
      ) : diskPressure === "elevated" ? (
        <span className="text-warning-foreground">
          {warningFree !== null
            ? gt`Running low on disk space · ${{ free: warningFree }} free`
            : gt`Running low on disk space`}
        </span>
      ) : null}
      <div
        className={
          hasWarning
            ? "mt-1.5 flex flex-col gap-0.5 border-t border-border/60 pt-1.5"
            : "flex flex-col gap-0.5"
        }
      >
        <span className="text-foreground">{summaryHeadline}</span>
        <span className="text-muted-foreground">{summaryDetail}</span>
      </div>
      {showDiskBreakdown ? (
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-0.5 border-t border-border/60 pt-1.5 tabular-nums">
          {storage.disks.map((disk) => (
            <div key={disk.mount} className="col-span-3 grid grid-cols-subgrid items-baseline">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span
                  dir={disk.displayName === disk.mount ? "ltr" : "auto"}
                  className="truncate text-foreground"
                >
                  {disk.displayName}
                </span>
                {disk.isT3Storage ? (
                  <span className="shrink-0 text-3xs text-muted-foreground">T3</span>
                ) : null}
              </span>
              <span className="whitespace-nowrap text-end text-foreground/80">
                {`${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
              </span>
              <span className="whitespace-nowrap text-end text-muted-foreground">
                {`${disk.usedPercent}%`}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** CPU, memory and disk on the machine the thread runs on, colored by whether work there stalls. */
export function ThreadDetailsMachineLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const hiddenThread = use(HiddenThreadContext);
  const documentVisible = useSyncExternalStore(
    subscribeDocumentVisibility,
    readDocumentVisible,
    readServerDocumentVisible,
  );
  const pollingActive = !hiddenThread && documentVisible;
  const result = useAtomValue(
    pollingActive
      ? serverEnvironment.liveHostResources({ environmentId, input: {} })
      : IDLE_HOST_RESOURCES_ATOM,
  );
  const pressure = useAtomValue(environmentHostPressureAtom, (pressures) =>
    pressures.get(environmentId),
  );
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  // A reconnecting query keeps its last sample, also briefly after it reconnects. Live gauges
  // stay hidden until a sample newer than the one held when the connection dropped arrives.
  const sample = result._tag === "Success" ? result.value : null;
  const [staleSample, setStaleSample] = useState<typeof sample>(null);
  if (!connected && sample !== null && sample !== staleSample) setStaleSample(sample);
  if (!connected || sample === null || sample === staleSample) return null;
  const snapshot = sample;
  const usedMemory = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const storage = summarizeHostStorage(snapshot);
  const cpuTone = toneOf(pressure?.cpu);
  const ioTone = toneOf(pressure?.io);
  const ioDetail = gt`Some tasks are waiting for disk reads or writes.`;
  return (
    <ThreadDetailsSection
      headingId="thread-details-machine-load-heading"
      title={gt`Machine load`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="grid grid-cols-[auto_minmax(1.5rem,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          label={gt({ context: "machine load row label" })`CPU`}
          fill={snapshot.cpuUtilization === null ? null : percentOf(snapshot.cpuUtilization)}
          tone={cpuTone}
          muted
          value={
            snapshot.cpuUtilization === null
              ? gt`Unavailable`
              : `${percentOf(snapshot.cpuUtilization)}%`
          }
          tooltip={
            <span className="text-foreground">
              {cpuTone === null
                ? gt`${plural(
                    { count: snapshot.cpuCount },
                    {
                      one: part`${{ count: snapshot.cpuCount }} CPU`,
                      other: part`${{ count: snapshot.cpuCount }} CPUs`,
                    },
                  )}`
                : gt`Some tasks are waiting for a free CPU.`}
            </span>
          }
        />
        <UsageRow
          label={gt({ context: "machine load row label" })`Memory`}
          fill={
            snapshot.totalMemoryBytes > 0 ? percentOf(usedMemory / snapshot.totalMemoryBytes) : null
          }
          tone={toneOf(pressure?.memory)}
          muted
          value={`${formatBytes(usedMemory)} / ${formatBytes(snapshot.totalMemoryBytes)}`}
          tooltip={
            <span className="text-foreground">
              {pressure?.memory === undefined || pressure.memory === "none"
                ? gt`${{ available: formatBytes(snapshot.availableMemoryBytes) }} available`
                : gt`Agents keep waiting while the system frees up memory.`}
            </span>
          }
        />
        {storage !== null ? (
          <UsageRow
            label={gt({ context: "machine load row label" })`Disk`}
            fill={storage.primary.usedPercent}
            tone={toneOf(pressure?.disk)}
            muted
            value={`${formatBytes(storage.primary.usedBytes)} / ${formatBytes(storage.primary.totalBytes)}`}
            ariaValue={gt`${{ used: formatBytes(storage.primary.usedBytes) }} of ${{ total: formatBytes(storage.primary.totalBytes) }} used, ${{ free: formatBytes(storage.primary.freeBytes) }} free`}
            tooltip={
              <DiskTooltip
                storage={storage}
                diskPressure={pressure?.disk}
                pressureFreeBytes={pressure?.diskFreeBytes}
              />
            }
          />
        ) : null}
        {ioTone !== null ? (
          <UsageRow
            label={gt({ context: "machine load row label" })`Disk I/O`}
            fill={null}
            tone={ioTone}
            value={
              ioTone === "error"
                ? gt({ context: "disk I/O wait time" })`High wait time`
                : gt({ context: "disk I/O wait time" })`Elevated wait time`
            }
            description={[ioDetail]}
            tooltip={ioDetail}
          />
        ) : null}
      </div>
      {snapshot.workload && snapshot.workload.jobs.length > 0 ? (
        <WorkloadJobs
          environmentId={environmentId}
          workload={snapshot.workload}
          sampledAt={snapshot.sampledAt}
        />
      ) : null}
    </ThreadDetailsSection>
  );
}

function WorkloadJobs({
  environmentId,
  workload,
  sampledAt,
}: {
  readonly environmentId: EnvironmentId;
  readonly workload: NonNullable<HostResourcesSnapshot["workload"]>;
  readonly sampledAt: number;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const view = useOwnerWindow();
  const threads = useAtomValue(environmentThreadShells.environmentThreadsAtom(environmentId));
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  function waitReason(reason: string) {
    switch (reason) {
      case "ramp-up":
      case "ramp_up":
        return gt`Waiting for other jobs to start`;
      case "memory_budget":
        return gt`Not enough memory budget`;
      case "memory":
        return gt`Low memory`;
      case "agents":
        return gt`Agent memory limit`;
      case "psi":
      case "memory_pressure":
        return gt`Memory pressure`;
      case "cpu-load":
      case "cpu-psi":
      case "cpu_pressure":
        return gt`High CPU load`;
      case "capacity":
      case "concurrency_limit":
        return gt`Concurrent job limit reached`;
      default:
        return gt`Waiting for capacity`;
    }
  }
  return (
    <ol className="mx-2.5 mt-2 divide-y divide-border/60 border-t border-border/60 text-xs">
      {workload.jobs.map((job, index) => {
        const thread = resolveWorkloadThread(job, threads, projects);
        const seconds = Math.max(0, Math.floor((sampledAt - (job.started ?? job.queued)) / 1000));
        const running = job.started !== undefined;
        const title = thread?.title.trim()
          ? standaloneThreadTitle(
              thread,
              thread.projectChat
                ? projects.find((project) => project.id === thread.projectId)?.title
                : null,
            )
          : job.project;
        const command = job.commandLine ?? job.command;
        const tier = job.tier === "auto" ? undefined : job.tier;
        const memory =
          job.estimatedMemoryBytes === undefined ? null : formatBytes(job.estimatedMemoryBytes);
        const badge = memory
          ? "~" + memory.replace(/ ([KMGT])B$/, "$1")
          : tier?.charAt(0).toUpperCase();
        const status = running ? gt`Running` : gt`Queued`;
        const position = running
          ? null
          : workload.jobs.slice(0, index + 1).filter((item) => item.started === undefined).length;
        return (
          <li key={JSON.stringify([job.queued, job.project, job.threadId, job.agent, job.command])}>
            <Collapsible>
              <CollapsibleTrigger className="group flex w-full items-center gap-1.5 py-1.5 text-start hover:text-foreground">
                <span className={running ? "text-success-foreground" : "text-warning-foreground"}>
                  <span aria-hidden="true">●</span>
                  <span className="sr-only">{status}</span>
                </span>
                <span className="min-w-0 flex-1 truncate font-medium" dir={textDirection(title)}>
                  {title}
                </span>
                {badge && (
                  <span className="shrink-0 rounded bg-muted px-1 text-2xs text-muted-foreground">
                    <span aria-hidden="true">{badge}</span>
                    <span className="sr-only">
                      {memory ? (
                        <>
                          {gt`Estimated memory`} {memory}
                        </>
                      ) : (
                        tier
                      )}
                    </span>
                  </span>
                )}
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
                </span>
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-3 shrink-0 text-muted-foreground group-aria-expanded:rotate-180"
                />
              </CollapsibleTrigger>
              <CollapsiblePanel animate={false}>
                <div className="flex flex-col gap-1.5 pb-2 wrap-anywhere">
                  {thread ? (
                    <button
                      type="button"
                      dir={textDirection(title)}
                      className="cursor-pointer text-start font-medium underline underline-offset-2"
                      onClick={() => {
                        const ref = resolveThreadOpenRoute(
                          { environmentId, threadId: thread.id },
                          thread,
                          view !== window,
                        );
                        void navigate({
                          to: "/$environmentId/$threadId",
                          params: buildThreadRouteParams(ref),
                          state: { workloadThreadKey: scopedThreadKey(ref) },
                        });
                      }}
                    >
                      {title}
                    </button>
                  ) : (
                    <span className="font-medium" dir={textDirection(title)}>
                      {title}
                    </span>
                  )}
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-muted-foreground">
                    <span
                      className={running ? "text-success-foreground" : "text-warning-foreground"}
                    >
                      {status}
                      {position !== null && (
                        <>
                          {" "}
                          #{position} · {waitReason(job.waitReason ?? workload.pressure)}
                        </>
                      )}
                    </span>
                    <span>
                      {gt`Agent`} <bdi>{job.agent}</bdi>
                    </span>
                    {memory && (
                      <span>
                        {gt`Estimated memory`} {memory}
                      </span>
                    )}
                    {tier && <span>{tier}</span>}
                    {thread && <bdi>{job.project}</bdi>}
                  </div>
                  <div className="flex items-start gap-1 rounded bg-muted/60 p-1">
                    <code
                      dir="ltr"
                      className="min-w-0 flex-1 p-1 font-mono whitespace-pre-wrap break-all"
                    >
                      {command}
                    </code>
                    <MessageCopyButton
                      text={command}
                      label={gt`Copy command`}
                      size="icon-xs"
                      variant="ghost"
                    />
                  </div>
                </div>
              </CollapsiblePanel>
            </Collapsible>
          </li>
        );
      })}
    </ol>
  );
}
