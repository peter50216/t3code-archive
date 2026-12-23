import { CheckIcon, Undo2Icon } from "lucide-react";
import type { MouseEventHandler, PointerEventHandler } from "react";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function SidebarSettlementButton({
  settled,
  label,
  className,
  onClick,
  onPointerDown,
}: {
  settled: boolean;
  label: string;
  className?: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
  onPointerDown: PointerEventHandler<HTMLButtonElement>;
}) {
  return (
    <SharedTooltipTrigger
      side="right"
      label={label}
      render={
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          onPointerDown={onPointerDown}
          className={cn(
            "inline-flex cursor-pointer items-center gap-1 rounded-md bg-transparent text-xs text-muted-foreground hover:text-foreground",
            settled ? "px-1.5" : "px-2",
            className,
          )}
        />
      }
    >
      {settled ? <Undo2Icon className="mb-px size-3.5" /> : <CheckIcon className="size-3" />}
    </SharedTooltipTrigger>
  );
}
