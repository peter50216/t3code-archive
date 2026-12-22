import { describe, expect, it } from "vite-plus/test";

import { composerShelfItems } from "./composerShelf.logic";

const items = [
  { id: "held-composer-send", variant: "info" },
  { id: "offline", group: "environment", variant: "error" },
  { id: "fresh-session", variant: "info" },
  { id: "reconnected", group: "environment", variant: "info" },
] as const;

describe("composerShelfItems", () => {
  it("keeps every banner while no question card is open", () => {
    expect(composerShelfItems(items, false)).toBe(items);
  });

  it("keeps held sends and environment errors next to a question card", () => {
    expect(composerShelfItems(items, true).map((item) => item.id)).toEqual([
      "held-composer-send",
      "offline",
    ]);
  });
});
