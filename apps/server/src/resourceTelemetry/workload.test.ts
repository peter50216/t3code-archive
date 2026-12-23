import { expect, it } from "@effect/vitest";
import { parseWorkload } from "./workload.ts";

const job = { agent: "claude", project: "example", command: "mise", tier: "heavy", queued: 1 };

it("omits stale or broken queues and strips private job IDs", () => {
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

it("keeps legacy jobs and ignores invalid command lines in the same queue", () => {
  const commandLine = "mise run test -- 'two words'";
  const text = JSON.stringify({
    updated: 500,
    pressure: "",
    jobs: [
      job,
      ...[`  ${commandLine}  `, "  ", 42, "x".repeat(16385)].map((value) => ({
        ...job,
        commandLine: value,
      })),
    ],
  });
  expect(parseWorkload(text, 600)?.jobs).toEqual([job, { ...job, commandLine }, job, job, job]);
});

it("accepts automatic and tierless jobs alongside legacy jobs under CPU pressure", () => {
  const auto = {
    ...job,
    tier: "auto",
    estimatedMemoryBytes: 3200000000,
    waitReason: "memory_budget",
  };
  const tierless = { agent: "codex", project: "example", command: "vp", queued: 2 };
  const text = JSON.stringify({
    updated: 500,
    pressure: "cpu-load",
    jobs: [auto, { ...tierless, estimatedMemoryBytes: -1, waitReason: " " }, job],
  });
  expect(parseWorkload(text, 600)?.jobs).toEqual([auto, tierless, job]);
});
