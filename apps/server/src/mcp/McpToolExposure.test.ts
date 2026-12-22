import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as McpToolExposure from "./McpToolExposure.ts";

const exposure = McpToolExposure.make(
  () => [],
  () => Effect.void,
);

// An agent must know t3_question before it has a question; a search would come too late.
it("lists t3_question and t3_project_focus_set before any search in both deferring modes", () => {
  assert.isTrue(exposure.isListed("session", "t3_question", "deferred"));
  assert.isTrue(exposure.isListed("session", "t3_question", "deferred-proxy"));
  assert.isTrue(exposure.isListed("session", "t3_project_focus_set", "deferred"));
  assert.isTrue(exposure.isListed("session", "t3_project_focus_set", "deferred-proxy"));
  assert.isFalse(exposure.isListed("session", "t3_pending_request", "deferred"));
  assert.isFalse(exposure.isListed("session", "t3_pending_request", "deferred-proxy"));
});

it("lists worker thread tools before search only in project chats", () => {
  for (const mode of ["deferred", "deferred-proxy"] as const) {
    for (const tool of ["t3_thread_read", "t3_thread_send"]) {
      assert.isTrue(exposure.isListed("session", tool, mode, true));
      assert.isFalse(exposure.isListed("session", tool, mode));
    }
    assert.isFalse(exposure.isListed("session", "t3_thread_launch", mode, true));
  }
});
