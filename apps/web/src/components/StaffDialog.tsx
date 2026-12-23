import { useAtom, useAtomValue, useAtomSet } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { useProject, useProjects } from "~/state/entities";
import { environmentProjects, projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { threadEnvironment } from "~/state/threads";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/input-group";

const projectTitleCollator = new Intl.Collator(undefined, { sensitivity: "base" });

export function useNewStaff(navigate: (ref: ScopedThreadRef) => void) {
  const gt = useGT();
  const create = useOrchestrationCommand(projectEnvironment.createStaff);
  return async (environmentId: EnvironmentId, projectId?: ScopedProjectRef["projectId"]) => {
    const result = await create({
      environmentId,
      input: {
        title: gt`New Staff`,
        untitled: true,
        allProjects: false,
        scopedProjectIds: projectId ? [projectId] : [],
      },
    });
    if (result._tag === "Success") navigate(scopeThreadRef(environmentId, result.value.threadId));
  };
}

type StaffAction = { kind: "scope" | "rename" } & ScopedProjectRef;
export const staffDialogAtom = Atom.make<StaffAction | null>(null);

export function StaffScope({
  project,
  canOperate,
}: {
  project: ScopedProjectRef;
  canOperate: boolean;
}) {
  const gt = useGT();
  const edit = useAtomSet(staffDialogAtom);
  const scope = useAtomValue(environmentProjects.staffScopeAtom(project));
  const projects = useAtomValue(
    environmentProjects.environmentProjectIndexAtom(project.environmentId),
  );
  return (
    <section>
      <div className="flex items-center justify-between text-sm font-medium">
        {gt`Project scope`}
        {canOperate && (
          <Button
            size="sm"
            variant="ghost-muted"
            onClick={() => edit({ ...project, kind: "scope" })}
          >{gt`Edit scope`}</Button>
        )}
      </div>
      <div className="mt-1 flex flex-wrap gap-1 text-xs text-muted-foreground">
        {scope.allProjects
          ? gt`All projects`
          : scope.scopedProjectIds.length === 0
            ? gt`No projects`
            : scope.scopedProjectIds.map((id) => (
                <Badge key={id} variant="secondary">
                  <span className="truncate">{projects.get(id)?.title ?? id}</span>
                </Badge>
              ))}
      </div>
    </section>
  );
}

export function StaffDialogHost() {
  const [action, setAction] = useAtom(staffDialogAtom);
  return action && <StaffDialog action={action} close={() => setAction(null)} />;
}

function StaffDialog({ action, close }: { action: StaffAction; close: () => void }) {
  const gt = useGT();
  const { environmentId } = action;
  const project = useProject(action);
  const scope = useAtomValue(
    action.kind === "scope" ? environmentProjects.staffScopeAtom(action) : emptyScope,
  );
  const [selected, setSelected] = useState(scope.scopedProjectIds);
  const [allProjects, setAllProjects] = useState(scope.allProjects);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState(project?.title ?? "");
  const [busy, setBusy] = useState(false);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const projects = useProjects().filter((p) => p.environmentId === environmentId);
  const choices = projects.filter((p) => !p.isScratch && !p.archivedAt);
  const available = new Set(choices.map((p) => p.id));
  const unavailable = selected
    .filter((id) => !available.has(id))
    .map((id) => ({ id, title: projects.find((p) => p.id === id)?.title ?? id }));
  const sorted = [...choices, ...unavailable].sort(
    (a, b) => projectTitleCollator.compare(a.title, b.title) || a.id.localeCompare(b.id),
  );
  const search = query.trim().toLowerCase();
  const visible = search ? sorted.filter((p) => p.title.toLowerCase().includes(search)) : sorted;
  const threadId = useAtomValue(environmentProjects.staffThreadIdAtom(action));
  const rename = useOrchestrationCommand(threadEnvironment.updateMetadata);
  const update = useOrchestrationCommand(projectEnvironment.update);
  const updateScope = useOrchestrationCommand(projectEnvironment.updateStaffScope);

  const disabled = busy || !canOperate || (action.kind !== "scope" && !title.trim());
  const submit = async () => {
    if (disabled) return;
    setBusy(true);
    const result =
      action.kind === "rename"
        ? threadId
          ? await rename({ environmentId, input: { threadId, title: title.trim() } })
          : await update({
              environmentId,
              input: { projectId: action.projectId, title: title.trim() },
            })
        : await updateScope({
            environmentId,
            input: { projectId: action.projectId, allProjects, scopedProjectIds: selected },
          });
    setBusy(false);
    if (result._tag === "Success") close();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{action.kind === "rename" ? gt`Rename` : gt`Edit scope`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            id="staff-form"
            className="space-y-4 text-sm"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {action.kind !== "scope" && (
              <label className="block space-y-1.5">
                <span>{gt`Topic`}</span>
                <Input required value={title} onChange={(event) => setTitle(event.target.value)} />
              </label>
            )}
            {action.kind !== "rename" && (
              <fieldset>
                <legend className="font-medium">{gt`Project scope`}</legend>
                <label className="flex items-center gap-2 py-2 pointer-coarse:min-h-11">
                  <Checkbox
                    checked={allProjects}
                    onCheckedChange={(checked) => {
                      setAllProjects(checked);
                      if (checked) setSelected([]);
                    }}
                  />
                  {gt`All projects`}
                </label>
                <InputGroup>
                  <InputGroupInput
                    type="search"
                    aria-label={gt`Search projects`}
                    placeholder={gt`Search projects`}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.preventDefault();
                    }}
                  />
                  {query && (
                    <InputGroupAddon align="inline-end">
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost-muted"
                        aria-label={gt`Clear search`}
                        onClick={() => setQuery("")}
                      >
                        <XIcon />
                      </Button>
                    </InputGroupAddon>
                  )}
                </InputGroup>
                {search && !visible.length ? (
                  <p role="status" className="py-4 text-center text-sm text-muted-foreground">
                    {gt`No matching projects.`}
                  </p>
                ) : (
                  !allProjects &&
                  !selected.length && (
                    <p className="mt-2 text-xs text-muted-foreground">{gt`No projects`}</p>
                  )
                )}
                <div className="mt-1 max-h-60 overflow-y-auto">
                  {visible.map((p) => (
                    <label
                      key={p.id}
                      className="flex items-center gap-2 py-1.5 pointer-coarse:min-h-11"
                    >
                      <Checkbox
                        disabled={allProjects}
                        checked={selected.includes(p.id)}
                        onCheckedChange={(checked) =>
                          setSelected(
                            checked ? [...selected, p.id] : selected.filter((id) => id !== p.id),
                          )
                        }
                      />
                      <span
                        className={
                          available.has(p.id) ? "truncate" : "truncate text-muted-foreground"
                        }
                        dir="auto"
                      >
                        {p.title}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>{gt`Cancel`}</Button>
          <Button type="submit" form="staff-form" disabled={disabled}>
            {gt`Save`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
const emptyScope = Atom.make({
  allProjects: false,
  scopedProjectIds: [] as readonly ScopedProjectRef["projectId"][],
});
