import { AuthSettingsWriteScope } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "./settingsLayout";

export function ProjectAntigravitySettings({
  member,
  grouped,
}: {
  member: SidebarProjectGroupMember;
  grouped: boolean;
}) {
  const gt = useGT();
  const { environmentId, id: projectId } = member;
  const permitted = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const query = useEnvironmentQuery(
    permitted
      ? projectEnvironment.listAntigravityGrants({ environmentId, input: { projectId } })
      : null,
  );
  const revoke = useAtomCommand(projectEnvironment.revokeAntigravityGrants);
  const [saving, setSaving] = useState(false);
  if (!permitted) return null;
  const remove = async (target: "all" | { id: string }) => {
    setSaving(true);
    const result = await revoke({ environmentId, input: { projectId, target } });
    setSaving(false);
    if (result._tag === "Success") query.refresh();
  };
  const title = gt`Antigravity permissions`;
  const disabled = saving || query.isPending;
  return (
    <SettingsSection
      title={
        grouped
          ? [title, member.environmentLabel ?? environmentId, member.workspaceRoot].join(" · ")
          : title
      }
    >
      {query.error ? (
        <SettingsRow
          title={query.error}
          control={
            <Button size="sm" variant="outline" onClick={query.refresh}>
              <T>Retry</T>
            </Button>
          }
        />
      ) : !query.data ? (
        <SettingsRow title={gt`Loading...`} />
      ) : query.data.length === 0 ? (
        <SettingsRow title={gt`No saved permissions for this project.`} />
      ) : (
        <>
          {query.data.map((grant) => (
            <SettingsRow
              key={grant.id}
              title={
                <span className="whitespace-pre-wrap wrap-anywhere">
                  {grant.command ?? (grant.kind === "read" ? gt`Read file` : gt`Edit file`)}
                </span>
              }
              description={
                <span className="whitespace-pre-wrap wrap-anywhere">
                  {grant.path}
                  {grant.bypassSandbox ? (
                    <>
                      {" "}
                      · <T>Outside the sandbox</T>
                    </>
                  ) : null}
                </span>
              }
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => void remove({ id: grant.id })}
                >
                  <T>Revoke</T>
                </Button>
              }
            />
          ))}
          <div className="flex justify-end px-3 py-2 sm:px-4">
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => void remove("all")}
            >
              <T>Clear all</T>
            </Button>
          </div>
        </>
      )}
    </SettingsSection>
  );
}
