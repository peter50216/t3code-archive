import { expect, it } from "@effect/vitest";
import { parseWorkload } from "./workload.ts";
it("omits stale or broken queues and strips private job IDs", () => {
  const job = { agent: "claude", project: "example", command: "mise", tier: "heavy", queued: 1 };
  const text = JSON.stringify({
    jobs: [
      { ...job, id: "private" },
      { ...job, threadId: "unexpected value", cwd: "/repo" },
    ],
    updated: 500,
    pressure: "memory",
  });
  expect(parseWorkload(text, 600)?.jobs).toEqual([
    job,
    { ...job, threadId: "unexpected value", cwd: "/repo" },
  ]);
  expect(parseWorkload(text, 20500)).toBeUndefined();
  expect(parseWorkload("{", 600)).toBeUndefined();
});
