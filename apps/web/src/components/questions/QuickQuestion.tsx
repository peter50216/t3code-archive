import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { textDirection } from "~/textDirection";
import ChatMarkdown from "../ChatMarkdown";
import { QuestionImages } from "../chat/PendingUserInputCard";
import { Button } from "../ui/button";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { CheckboxMark } from "../ui/checkbox";

export function QuickQuestion({
  question,
  selected,
  disabled,
  onToggle,
  onDismiss,
  cwd,
  threadRef,
  children,
}: {
  question: ThreadUserInputQuestion;
  selected: readonly string[];
  disabled: boolean;
  onToggle: (id: string, value: string) => void;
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
          onClick={() => setDetails(!details)}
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
          return (
            <Tooltip key={value}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-pressed={checked}
                    disabled={disabled}
                    onClick={() => onToggle(question.id, value)}
                    className="inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-start text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary/10 sm:min-h-7 sm:text-xs"
                  >
                    {question.multiSelect ? (
                      <CheckboxMark checked={checked} variant="contrast" />
                    ) : checked ? (
                      <CheckIcon className="size-3.5 shrink-0" />
                    ) : null}
                    <bdi className="min-w-0 wrap-anywhere">{option.label}</bdi>
                  </button>
                }
              />
              <TooltipPopup>{option.description}</TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
      {children}
    </section>
  );
}
