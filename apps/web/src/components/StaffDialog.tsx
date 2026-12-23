import { useAtom, useAtomValue, useAtomSet } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { useState } from "react";
import { useProject, useProjects } from "~/state/entities";
import { environmentProjects, projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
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

type StaffAction =
  | { kind: "create"; environmentId: EnvironmentId; projectId?: ScopedProjectRef["projectId"] }
  | ({ kind: "scope" | "rename" } & ScopedProjectRef);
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
  const project = useProject(action.kind === "create" ? null : action);
  const scope = useAtomValue(
    action.kind === "scope" ? environmentProjects.staffScopeAtom(action) : emptyScope,
  );
  const [selected, setSelected] = useState(
    action.kind === "create" && action.projectId ? [action.projectId] : scope.scopedProjectIds,
  );
  const [allProjects, setAllProjects] = useState(scope.allProjects);
  const [title, setTitle] = useState(project?.title ?? "");
  const [busy, setBusy] = useState(false);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const projects = useProjects().filter((p) => p.environmentId === environmentId);
  const choices = projects.filter((p) => !p.isScratch && !p.archivedAt);
  const available = new Set(choices.map((p) => p.id));
  const create = useOrchestrationCommand(projectEnvironment.createStaff);
  const update = useOrchestrationCommand(projectEnvironment.update);
  const updateScope = useOrchestrationCommand(projectEnvironment.updateStaffScope);
  const navigate = useNavigate();

  const disabled = busy || !canOperate || (action.kind !== "scope" && !title.trim());
  const submit = async () => {
    if (disabled) return;
    setBusy(true);
    if (action.kind === "create") {
      const result = await create({
        environmentId,
        input: { title: title.trim(), allProjects, scopedProjectIds: selected },
      });
      setBusy(false);
      if (result._tag !== "Success") return;
      close();

      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, result.value.threadId)),
      });
      return;
    }
    const result =
      action.kind === "rename"
        ? await update({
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
          <DialogTitle>
            {action.kind === "create"
              ? gt`New Staff`
              : action.kind === "rename"
                ? gt`Rename`
                : gt`Edit scope`}
          </DialogTitle>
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
                <label className="flex items-center gap-2 border-b py-2">
                  <Checkbox
                    checked={allProjects}
                    onCheckedChange={(checked) => {
                      setAllProjects(checked);
                      if (checked) setSelected([]);
                    }}
                  />
                  {gt`All projects`}
                </label>
                {!allProjects && !selected.length && (
                  <p className="mt-2 text-xs text-muted-foreground">{gt`No projects`}</p>
                )}
                <div className="max-h-60 overflow-y-auto">
                  {choices.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 py-1.5">
                      <Checkbox
                        disabled={allProjects}
                        checked={selected.includes(p.id)}
                        onCheckedChange={(checked) =>
                          setSelected(
                            checked ? [...selected, p.id] : selected.filter((id) => id !== p.id),
                          )
                        }
                      />
                      <span className="truncate" dir="auto">
                        {p.title}
                      </span>
                    </label>
                  ))}
                  {selected
                    .filter((id) => !available.has(id))
                    .map((id) => (
                      <label
                        key={id}
                        className="flex items-center gap-2 py-1.5 text-muted-foreground"
                      >
                        <Checkbox
                          checked
                          onCheckedChange={() =>
                            setSelected(selected.filter((item) => item !== id))
                          }
                        />
                        <span className="truncate">
                          {projects.find((p) => p.id === id)?.title ?? id}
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
            {action.kind === "create" ? gt`Create` : gt`Save`}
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
