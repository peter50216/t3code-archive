import * as Schema from "effect/Schema";

export const OrchestratorMcpTaskRole = Schema.Literals([
  "implementation",
  "research",
  "review",
  "design",
  "test",
  "general",
]);
export type OrchestratorMcpTaskRole = typeof OrchestratorMcpTaskRole.Type;

export const ProjectModelRole = Schema.Literals([
  "primary",
  "worker",
  ...OrchestratorMcpTaskRole.literals,
]);
export type ProjectModelRole = typeof ProjectModelRole.Type;

export function projectRoleFields<S extends Schema.Top>(field: S) {
  return Object.fromEntries(ProjectModelRole.literals.map((role) => [role, field])) as Record<
    ProjectModelRole,
    S
  >;
}
