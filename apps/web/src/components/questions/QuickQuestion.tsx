import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, Undo2Icon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { DEFAULT_QUICK_ANSWER_DELAY } from "../../hooks/useQuickAnswerDelay";
import { textDirection } from "~/textDirection";
import ChatMarkdown from "../ChatMarkdown";
import { HtmlRenderFrame } from "../chat/HtmlRenderFrame";
import { QuestionImages } from "../chat/PendingUserInputCard";
import { Button } from "../ui/button";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { CheckboxMark } from "../ui/checkbox";
import type { QuickAnswerCountdown } from "./quickAnswerCountdown";

function CountdownFill({ delay, deadline }: QuickAnswerCountdown) {
  // The timer survives navigation. Resume the fill at the elapsed time on mount.
  const [mountedAt] = useState(() => Date.now());
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 origin-left bg-primary/25 dark:bg-primary/40 motion-safe:animate-quick-answer-fill"
      style={{
        animationDuration: `${delay}s`,
        animationDelay: `${deadline - delay * 1000 - mountedAt}ms`,
      }}
    />
  );
}

export function QuickQuestion({
  question,
  selected,
  disabled,
  countdown,
  onExpand,
  onToggle,
  onDismiss,
  cwd,
  threadRef,
  children,
}: {
  question: ThreadUserInputQuestion;
  selected: readonly string[];
  disabled: boolean;
  countdown: QuickAnswerCountdown | null;
  onExpand: (() => void) | undefined;
  onToggle: (id: string, value: string, collapsed: boolean) => void;
  onDismiss: () => void;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  children: ReactNode;
}) {
  const gt = useGT();
  const [details, setDetails] = useState(false);
  return (
    <section className="flex min-w-0 flex-col gap-1.5 px-2 py-2 wrap-anywhere">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <div dir={textDirection(question.header)} className="font-medium text-muted-foreground">
            {question.header}
          </div>
          <ChatMarkdown
            text={question.question}
            cwd={cwd}
            threadRef={threadRef}
            className="text-sm"
          />
        </div>
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={details}
          onClick={() => {
            if (!details) onExpand?.();
            setDetails(!details);
          }}
        >
          {details ? gt`Hide details` : gt`Details`}
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Dismiss`}
          disabled={disabled}
          onClick={onDismiss}
        >
          <XIcon />
        </Button>
      </div>
      {details && (
        <div className="space-y-1.5 text-muted-foreground">
          {question.explanation && (
            <ChatMarkdown text={question.explanation} cwd={cwd} threadRef={threadRef} />
          )}
          {question.htmlRender && (
            <HtmlRenderFrame
              key={question.htmlRender.attachmentId}
              environmentId={threadRef.environmentId}
              threadRef={threadRef}
              htmlRender={question.htmlRender}
              maxHeight="45dvh"
            />
          )}
          {question.images?.length ? (
            <QuestionImages images={question.images} cwd={cwd} threadRef={threadRef} />
          ) : null}
          {question.options.map((option) => (
            <div key={option.value ?? option.label}>
              <bdi className="font-medium text-foreground">{option.label}</bdi>{" "}
              <bdi>{option.description}</bdi>
              {option.preview && (
                <ChatMarkdown text={option.preview} cwd={cwd} threadRef={threadRef} lineBreaks />
              )}
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {question.options.map((option) => {
          const value = option.value ?? option.label;
          const checked = selected.includes(value);
          const active = checked && !question.multiSelect ? countdown : null;
          return (
            <Tooltip key={value}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-pressed={checked}
                    disabled={disabled}
                    onClick={() => onToggle(question.id, value, !details)}
                    className="relative inline-flex min-h-8 max-w-full cursor-pointer items-center overflow-hidden rounded-full border bg-background px-3 py-1 text-start text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary/10 sm:min-h-7 sm:text-xs"
                  >
                    {active && <CountdownFill key={active.deadline} {...active} />}
                    <span className="relative z-10 inline-flex min-w-0 items-center gap-1.5">
                      {question.multiSelect ? (
                        <CheckboxMark checked={checked} variant="contrast" />
                      ) : active ? (
                        <Undo2Icon className="size-3.5 shrink-0" />
                      ) : (
                        <CheckIcon className={`size-3.5 shrink-0 ${checked ? "" : "invisible"}`} />
                      )}
                      <bdi className="min-w-0 wrap-anywhere">{option.label}</bdi>
                      {!question.multiSelect && (
                        <span
                          className={`inline-flex min-w-7 shrink-0 justify-center rounded-full bg-primary px-1.5 text-xs leading-4.5 font-semibold text-primary-foreground tabular-nums ${active ? "" : "invisible"}`}
                        >
                          <span className="sr-only">{gt`Undo`}</span>
                          {gt`${{ seconds: active?.seconds ?? DEFAULT_QUICK_ANSWER_DELAY }}s`}
                        </span>
                      )}
                    </span>
                  </button>
                }
              />
              <TooltipPopup>{active ? gt`Undo` : option.description}</TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
      {children}
    </section>
  );
}
