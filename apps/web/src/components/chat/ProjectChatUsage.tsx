import type { OrchestrationV2RunAttempt, TurnTokenUsage } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChartNoAxesColumnIcon } from "lucide-react";

export function ProjectChatUsage({
  usage,
  prepared,
  model,
}: {
  usage: TurnTokenUsage | undefined;
  prepared: OrchestrationV2RunAttempt["preparedInputBytes"];
  model: string;
}) {
  const gt = useGT();
  if (!usage && !prepared) return null;
  const number = (n: number | undefined) => (n === undefined ? "?" : n.toLocaleString());
  const row = (name: string, n: number | undefined) => (
    <div className="flex items-baseline justify-between gap-2">
      <dt>{name}</dt>
      <dd className="shrink-0 font-mono tabular-nums text-foreground">{number(n)}</dd>
    </div>
  );
  return (
    <details className="min-w-0 text-xs text-muted-foreground">
      <summary className="cursor-pointer list-none rounded-sm py-1 hover:text-foreground">
        <span className="flex items-center gap-1.5">
          <ChartNoAxesColumnIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{usage?.models?.join(", ") || model}</span>
          <span className="ml-auto shrink-0 tabular-nums">
            ↑ {number(usage?.inputTokens)} ↓ {number(usage?.outputTokens)}
          </span>
        </span>
      </summary>
      <dl className="space-y-1 py-2">
        {row(gt`Input tokens`, usage?.inputTokens)}
        {row(gt`Cache reads`, usage?.cachedInputTokens)}
        {row(gt`Cache writes`, usage?.cacheCreationTokens)}
        {row(gt`Output tokens`, usage?.outputTokens)}
        {row(gt`Reasoning tokens`, usage?.reasoningTokens)}
        {prepared && (
          <>
            <div className="my-2 border-t" />
            {row(gt`Prompt bytes`, prepared.prompt)}
            {row(gt`Turn notes in bytes`, prepared.turnNotes)}
            {prepared.projectChat !== undefined &&
              row(gt`Project chat bytes in notes`, prepared.projectChat)}
          </>
        )}
      </dl>
      <p className="pb-1 leading-relaxed">
        <T>
          Last turn only. Input includes cache use. Output includes reasoning. A question mark means
          the value is unknown.
        </T>
      </p>
    </details>
  );
}
