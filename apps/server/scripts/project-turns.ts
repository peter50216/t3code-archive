#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqlite from "node:sqlite";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";

class ProjectReportError extends Schema.TaggedError<ProjectReportError>()("ProjectReportError", {
  cause: Schema.Defect(),
}) {}

// One row per provider turn. Deduplicate runMessageBytes by runMessageId across retries.
// A context snapshot describes one request and cannot replace the turn counters.
const report = `
WITH recent AS MATERIALIZED (
  SELECT v.rowid AS turn_row
  FROM projection_projects p
  JOIN orchestration_v2_projection_threads t ON t.project_id = p.project_id
  JOIN orchestration_v2_projection_provider_turns v ON v.thread_id = t.thread_id
  WHERE p.project_id = ? AND p.deleted_at IS NULL AND t.deleted_at IS NULL
    AND v.completed_at IS NOT NULL
  ORDER BY v.completed_at DESC, v.provider_turn_id LIMIT ?
), details AS (
  SELECT v.*, t.project_id,
    json_extract(t.payload_json, '$.lineage.parentThreadId') AS parent,
    json_extract(t.payload_json, '$.lineage.relationshipToParent') AS relation,
    json_extract(t.payload_json, '$.delegatedFrom.threadId') AS delegated_from,
    json_extract(t.payload_json, '$.workflowRun') IS NOT NULL AS workflow
  FROM recent JOIN orchestration_v2_projection_provider_turns v ON v.rowid = recent.turn_row
  JOIN orchestration_v2_projection_threads t ON t.thread_id = v.thread_id
)
SELECT v.project_id AS projectId, v.thread_id AS threadId, v.parent AS parentThreadId,
  v.delegated_from AS delegatedFrom, v.relation AS relationship, v.workflow AS workflow,
  CASE WHEN json_extract(a.payload_json,'$.preparedInputBytes.projectChat') IS NOT NULL THEN 'coordinator'
  ELSE (SELECT CASE substr(json_extract(child.payload_json,'$.prompt'),1,
           instr(json_extract(child.payload_json,'$.prompt'),char(10))-1)
     WHEN 'Act as the implementation sub-agent for this task.' THEN 'implementation'
     WHEN 'Act as the review sub-agent for this task.' THEN 'review'
     WHEN 'Act as the test sub-agent for this task.' THEN 'test'
     WHEN 'Act as the research sub-agent for this task.' THEN 'research'
     WHEN 'Act as the design sub-agent for this task.' THEN 'design'
   END FROM orchestration_v2_projection_subagents child
   WHERE child.child_thread_id = v.thread_id AND child.thread_id = v.parent
   ORDER BY child.started_at ASC, child.rowid ASC LIMIT 1) END AS roleHint,
  (SELECT prev.completed_at FROM orchestration_v2_projection_provider_turns prev
    WHERE prev.provider_thread_id = v.provider_thread_id AND prev.ordinal < v.ordinal
    ORDER BY prev.ordinal DESC LIMIT 1) AS previousTurnCompletedAt,
  n.kind AS nodeKind, n.run_id AS runId, v.run_attempt_id AS attemptId,
  json_extract(a.payload_json,'$.reason') AS attemptReason,
  json_extract(a.payload_json,'$.preparedInputBytes.prompt') AS attemptPromptBytes,
  json_extract(a.payload_json,'$.preparedInputBytes.turnNotes') AS attemptTurnNotesBytes,
  json_extract(a.payload_json,'$.preparedInputBytes.projectChat') AS projectChatBytes,
  json_extract(r.payload_json,'$.projectChatHandoff') AS projectChatHandoff,
  json_extract(a.payload_json,'$.preparedInputBytes.outputInstructions') AS attemptOutputInstructionsBytes,
  v.provider_turn_id AS turnId, v.provider_thread_id AS sessionId, v.status,
  v.started_at AS startedAt, v.completed_at AS completedAt,
  pt.driver, pt.provider_instance_id AS providerInstanceId,
  json_extract(r.payload_json,'$.modelSelection.model') AS requestedModel,
  (SELECT json_extract(opt.value,'$.value')
    FROM json_each(r.payload_json,'$.modelSelection.options') opt
    WHERE json_extract(opt.value,'$.id') IN ('reasoningEffort','effort','thinkingLevel','thought_level','variant')
    LIMIT 1) AS requestedEffort,
  json_extract(v.payload_json,'$.model') AS executedModel,
  json_extract(v.payload_json,'$.turnTokenUsage.models') AS reportedModels,
  json_extract(m.payload_json,'$.createdBy') AS runOrigin,
  json_extract(m.payload_json,'$.scheduledTaskId') IS NOT NULL AS scheduled,
  json_extract(m.payload_json,'$.idleCompaction') AS idleCompaction,
  json_extract(m.payload_json,'$.creationSource') AS runSource,
  json_extract(r.payload_json,'$.userMessageId') AS runMessageId,
  length(CAST(json_extract(m.payload_json,'$.text') AS BLOB)) AS runMessageBytes,
  json_extract(v.payload_json,'$.tokenUsage.usedTokens') AS contextTokens,
  json_extract(v.payload_json,'$.tokenUsage.maxTokens') AS contextCapacity,
  json_extract(v.payload_json,'$.tokenUsage.promptCacheExpiresAt') AS cacheExpiresAt,
  coalesce(json_extract(v.payload_json,'$.turnTokenUsage.usageStatus'),'unavailable') AS coverage,
  json_extract(v.payload_json,'$.turnTokenUsage.usageScope') AS scope,
  json_extract(v.payload_json,'$.turnTokenUsage.localCommand') AS localCommand,
  json_extract(v.payload_json,'$.turnTokenUsage.inputTokens') AS inputTokens,
  json_extract(v.payload_json,'$.turnTokenUsage.cachedInputTokens') AS cacheReadTokens,
  json_extract(v.payload_json,'$.turnTokenUsage.cacheCreationTokens') AS cacheWriteTokens,
  json_extract(v.payload_json,'$.turnTokenUsage.outputTokens') AS outputTokens,
  json_extract(v.payload_json,'$.turnTokenUsage.reasoningTokens') AS reasoningTokens,
  json_extract(v.payload_json,'$.turnTokenUsage.otherUsage.inputTokens') AS otherInputTokens,
  json_extract(v.payload_json,'$.turnTokenUsage.otherUsage.outputTokens') AS otherOutputTokens
FROM details v
JOIN orchestration_v2_projection_nodes n ON n.node_id = v.node_id
JOIN orchestration_v2_projection_provider_threads pt ON pt.provider_thread_id = v.provider_thread_id
LEFT JOIN orchestration_v2_projection_run_attempts a ON a.attempt_id = v.run_attempt_id
LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = n.run_id AND r.thread_id = v.thread_id
LEFT JOIN orchestration_v2_projection_messages m ON m.message_id = json_extract(r.payload_json,'$.userMessageId') AND m.thread_id = v.thread_id
ORDER BY v.completed_at DESC, v.provider_turn_id`;

const encodeReport = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeModels = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export const projectTurns = Effect.fn("projectTurns")(function* (input: {
  database: string;
  project: string;
  limit: number;
}) {
  return yield* Effect.try({
    try: () => {
      using db = new NodeSqlite.DatabaseSync(input.database, { readOnly: true });
      const rows = db.prepare(report).all(input.project, input.limit);
      return rows.map(({ reportedModels, ...row }) => ({
        ...row,
        reportedModels: typeof reportedModels === "string" ? decodeModels(reportedModels) : null,
      }));
    },
    catch: (cause) => new ProjectReportError({ cause }),
  });
});

const command = Command.make(
  "project-turns",
  {
    database: Flag.String("database"),
    project: Flag.String("project").pipe(Flag.withDescription("Local T3 project ID.")),
    limit: Flag.Int("limit").pipe(
      Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10000 }))),
      Flag.withDefault(200),
    ),
  },
  Effect.fn("projectTurns.print")(function* (input) {
    const rows = yield* projectTurns(input);
    yield* Console.log(yield* encodeReport({ version: 1, turns: rows }));
  }),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
