import { useGT } from "gt-react";
import { Badge } from "../ui/badge";
import type { ProjectStatus } from "./projectStatus";

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const gt = useGT();
  const { kind, count } = status;
  const label = {
    approval: gt`Needs approval`,
    input: gt`Awaiting input`,
    failed: gt`Failed`,
    working: gt`Working`,
    done: gt`Done`,
    idle: gt`Idle`,
  }[kind];
  const variant = (
    {
      approval: "warning",
      input: "warning",
      failed: "error",
      working: "info",
      done: "success",
      idle: "secondary",
    } as const
  )[kind];
  return (
    <Badge variant={variant}>
      {label}
      {count > 0 && <span className="tabular-nums">{count}</span>}
    </Badge>
  );
}
