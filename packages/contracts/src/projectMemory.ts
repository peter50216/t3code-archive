import * as Schema from "effect/Schema";
import { IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const text = (limit: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(limit));
const id = text(128);
export const PROJECT_MEMORY_LIMITS = {
  decisions: 50,
  links: 30,
  decision: 240,
  rationale: 1000,
  label: 100,
  url: 2048,
  note: 500,
} as const;
const decisionFields = {
  decision: text(PROJECT_MEMORY_LIMITS.decision),
  rationale: Schema.optionalKey(text(PROJECT_MEMORY_LIMITS.rationale)),
  sourceThreadId: Schema.optionalKey(ThreadId),
};
const linkFields = {
  label: text(PROJECT_MEMORY_LIMITS.label),
  url: text(PROJECT_MEMORY_LIMITS.url).check(
    Schema.makeFilter(
      (value) => {
        try {
          return /^https?:\/\//i.test(value) && new URL(value).hostname.length > 0;
        } catch {
          return false;
        }
      },
      {
        message: "Use an HTTP or HTTPS URL.",
      },
    ),
  ),
  note: Schema.optionalKey(text(PROJECT_MEMORY_LIMITS.note)),
};

export const ProjectDecision = Schema.Struct({ id, createdAt: IsoDateTime, ...decisionFields });
export type ProjectDecision = typeof ProjectDecision.Type;
export const ProjectLink = Schema.Struct({ id, ...linkFields });
export type ProjectLink = typeof ProjectLink.Type;
export const ProjectMemory = Schema.Struct({
  decisions: Schema.Array(ProjectDecision).check(
    Schema.isMaxLength(PROJECT_MEMORY_LIMITS.decisions),
  ),
  links: Schema.Array(ProjectLink).check(Schema.isMaxLength(PROJECT_MEMORY_LIMITS.links)),
});
export type ProjectMemory = typeof ProjectMemory.Type;

export const ProjectMemoryMutation = Schema.Union([
  Schema.Struct({ type: Schema.Literal("addDecision"), ...decisionFields }),
  Schema.Struct({ type: Schema.Literal("updateDecision"), id, ...decisionFields }),
  Schema.Struct({ type: Schema.Literal("removeDecision"), id }),
  Schema.Struct({ type: Schema.Literal("addLink"), ...linkFields }),
  Schema.Struct({ type: Schema.Literal("updateLink"), id, ...linkFields }),
  Schema.Struct({ type: Schema.Literal("removeLink"), id }),
]);
export type ProjectMemoryMutation = typeof ProjectMemoryMutation.Type;
