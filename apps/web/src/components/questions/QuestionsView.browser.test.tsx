import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
  type QuestionListItem,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, fakeTimers, render, type Screen } from "../../../test/render";
import { ThreadQuestionDock } from "./ThreadQuestionDock";
import { questionCardPrompt, type QuestionSource } from "./questions.logic";
import { QuestionsView } from "./QuestionsView";

const RESPOND = "environment-data:commands:thread:respond-to-user-input";
const DISMISS = "environment-data:commands:thread:dismiss-user-input";

const state = vi.hoisted(() => ({
  commands: [] as Array<readonly [label: string, environmentId: string, input: unknown]>,
  failWith: null as string | null,
  readOnly: new Set<string>(),
}));

function recordCommand(command: { readonly label: string }) {
  return (value: { readonly environmentId: string; readonly input: unknown }) => {
    state.commands.push([command.label, value.environmentId, value.input]);
    return Promise.resolve(
      state.failWith === null
        ? AsyncResult.success(undefined)
        : AsyncResult.failure(Cause.fail(new Error(state.failWith))),
    );
  };
}

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: ((environmentId: string) => !state.readOnly.has(environmentId)) as never,
}));
vi.mock(import("../../state/use-orchestration-command"), async (original) => ({
  ...(await original()),
  useOrchestrationCommand: recordCommand as never,
}));
const liveQuestions = Atom.make<QuestionSource["result"]>(AsyncResult.initial());
const providers = Atom.make([
  { instanceId: "claude", driver: "claude", displayName: "Claude" },
] as never);
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, questionsLive: () => liveQuestions as never },
    providersIgnoringCheckedAtAtom: (() => providers) as never,
  };
});
// The chat's renderer loads its highlighter; the question text only has to reach the page.
vi.mock("../ChatMarkdown", () => ({
  default: ({ text, cwd }: { readonly text: string; readonly cwd: string | undefined }) => (
    <div data-cwd={cwd ?? ""}>{text}</div>
  ),
}));
// The web thread runs in a worktree; the api thread runs in the project folder.
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useThreadShell: ((ref: { readonly threadId: string } | null) =>
    ref?.threadId === "web" ? { worktreePath: "/work/website-web" } : null) as never,
  useProject: ((ref: { readonly projectId: string } | null) =>
    ref?.projectId === "project" ? { workspaceRoot: "/work/website" } : null) as never,
}));

const laptop = EnvironmentId.make("laptop");
const server = EnvironmentId.make("server");

function question(
  requestId: string,
  threadId: string,
  minute: number,
  fields: Partial<QuestionListItem> = {},
): QuestionListItem {
  return {
    requestId: RuntimeRequestId.make(requestId),
    threadId: ThreadId.make(threadId),
    threadTitle: `Fix the ${threadId} build`,
    projectId: ProjectId.make("project"),
    projectTitle: "Website",
    providerInstanceId: ProviderInstanceId.make("claude"),
    model: "claude-opus-5-5",
    createdAt: DateTime.makeUnsafe(Date.UTC(2026, 11, 3, 0, minute)),
    updatedAt: DateTime.makeUnsafe(Date.UTC(2026, 11, 3, 0, minute)),
    origin: "t3_question",
    revision: 1,
    questions: [
      {
        id: "q1",
        header: `Pick for ${requestId}`,
        question: `Which database for ${requestId}?`,
        options: [
          { label: "Postgres", description: "Server" },
          { label: "SQLite", description: "File" },
        ],
      },
    ],
    responseMode: "message",
    ...fields,
  };
}

const sources = (...questions: QuestionListItem[]): ReadonlyArray<QuestionSource> => [
  { environmentId: laptop, result: AsyncResult.success({ questions }) },
];

// The laptop has the web thread, the server has the api thread: one answer goes to each.
const twoEnvironments = (): ReadonlyArray<QuestionSource> => [
  {
    environmentId: laptop,
    result: AsyncResult.success({ questions: [question("r1", "web", 10)] }),
  },
  {
    environmentId: server,
    result: AsyncResult.success({ questions: [question("r2", "api", 20)] }),
  },
];

function card(screen: Pick<Screen, "getByTestId" | "getByText">, requestId: string) {
  return screen
    .getByTestId("question-card")
    .filter({ has: screen.getByText(`Pick for ${requestId}`) });
}

function reset() {
  state.commands = [];
  state.failWith = null;
  state.readOnly = new Set();
}

describe("QuestionsView", () => {
  it("lists the questions of two threads, the oldest thread first", async () => {
    reset();
    await using screen = await render(
      <QuestionsView sources={sources(question("r2", "api", 20), question("r1", "web", 10))} />,
    );

    const threads = screen.getByTestId("question-thread");
    await expect.element(threads.nth(0)).toMatchTextContent("Fix the web build");
    await expect.element(threads.nth(1)).toMatchTextContent("Fix the api build");
    await expect.element(threads.nth(0)).toMatchTextContent("Website");
    await expect.element(threads.nth(0)).toMatchTextContent("Claude · claude-opus-5-5");
    await expect.element(screen.getByText("Which database for r1?")).toBeVisible();
    await expect.element(screen.getByText("Which database for r2?")).toBeVisible();
    await expect
      .element(screen.getByRole("link", { name: "Fix the web build" }))
      .toHaveAttribute("href", "/laptop/web");
  });

  it("resolves the question's paths in its thread's worktree or project folder", async () => {
    reset();
    await using screen = await render(
      <QuestionsView sources={sources(question("r2", "api", 20), question("r1", "web", 10))} />,
    );

    await expect
      .element(screen.getByText("Which database for r1?"))
      .toHaveAttribute("data-cwd", "/work/website-web");
    await expect
      .element(screen.getByText("Which database for r2?"))
      .toHaveAttribute("data-cwd", "/work/website");
  });

  it("submits the picked answer with the revision it saw", async () => {
    reset();
    await using screen = await render(
      <QuestionsView sources={sources(question("r1", "web", 10, { revision: 2 }))} />,
    );

    await expect.element(screen.getByRole("button", { name: "Discuss" })).not.toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Submit" });
    await expect.element(submit).toBeDisabled();
    await screen.getByRole("button", { name: /SQLite/ }).click();
    await submit.click();

    await vi.waitFor(() =>
      expect(state.commands).toEqual([
        [
          RESPOND,
          "laptop",
          {
            threadId: "web",
            requestId: "r1",
            answers: { q1: "SQLite" },
            expectedRevision: 2,
          },
        ],
      ]),
    );
  });

  it("keeps the selection and note across a remount until submission succeeds", async () => {
    reset();
    const source = sources(question("note", "web", 10));
    await using screen = await render(<QuestionsView sources={source} />);
    const input = screen.getByRole("textbox", { name: "Your own answer" });
    const sqlite = screen.getByRole("button", { name: /SQLite/ });
    await userEvent.fill(input, "Local only");
    await sqlite.click();
    await expect.element(input).toHaveValue("Local only");
    await sqlite.click();
    await expect.element(sqlite).toHaveAttribute("aria-pressed", "false");
    await sqlite.click();
    await userEvent.fill(input, "Local only please");
    await screen.rerender(<QuestionsView sources={[]} />);
    await screen.rerender(<QuestionsView sources={source} />);
    await expect.element(sqlite).toHaveAttribute("aria-pressed", "true");
    await expect.element(input).toHaveValue("Local only please");
    await screen.getByRole("button", { name: "Submit" }).click();
    await vi.waitFor(() =>
      expect(state.commands[0]?.[2]).toMatchObject({
        answers: { q1: "SQLite\nLocal only please" },
      }),
    );
    await screen.rerender(<QuestionsView sources={[]} />);
    await screen.rerender(<QuestionsView sources={source} />);
    await expect.element(input).toHaveValue("");
    await expect.element(sqlite).toHaveAttribute("aria-pressed", "false");
  });

  function dockFor(id: string, multiSelect = false) {
    const item = question(id, "web", 10);
    return (
      <ThreadQuestionDock
        threadRef={{ environmentId: laptop, threadId: item.threadId }}
        projectId={item.projectId}
        prompts={[
          {
            ...questionCardPrompt(item),
            origin: "t3_question",
            questions: item.questions.map((q) => ({ ...q, multiSelect })),
          },
        ]}
      />
    );
  }

  // Vitest advances fake timers while it waits for a browser click to finish.
  function startTimedPick(chip: ReturnType<Screen["getByRole"]>) {
    return act(() => (chip.element() as HTMLButtonElement).click());
  }

  function advance(ms: number) {
    return act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("counts down across navigation and sends the selected answer after unmount", async () => {
    reset();
    await using screen = await render(dockFor("away"));
    using _timers = fakeTimers();
    const chip = screen.getByRole("button", { name: /SQLite/ });
    await startTimedPick(chip);
    await expect.element(chip).toHaveAccessibleName(/Undo.*3s/);
    await screen.rerender(null);
    await advance(2000);
    await screen.rerender(dockFor("away"));
    await expect.element(chip).toHaveAccessibleName(/Undo.*1s/);
    await screen.unmount();
    await advance(999);
    expect(state.commands).toEqual([]);
    await advance(1);
    expect(state.commands).toEqual([
      [
        RESPOND,
        "laptop",
        {
          threadId: "web",
          requestId: "away",
          answers: { q1: "SQLite" },
          expectedRevision: 1,
        },
      ],
    ]);
  });

  it("cancels a withdrawn question even after the dock unmounts", async () => {
    reset();
    const registry = AtomRegistry.make();
    registry.set(
      liveQuestions,
      AsyncResult.success({ questions: [question("withdraw", "web", 10)] }),
    );
    await using screen = await render(
      <RegistryContext.Provider value={registry}>{dockFor("withdraw")}</RegistryContext.Provider>,
    );
    using _timers = fakeTimers();
    const chip = screen.getByRole("button", { name: /SQLite/ });
    await chip.click();
    await expect.element(chip).toHaveAccessibleName(/Undo.*3s/);
    await screen.unmount();
    registry.set(liveQuestions, AsyncResult.success({ questions: [] }));
    await advance(3000);
    expect(state.commands).toEqual([]);
    registry.dispose();
  });

  it("undoes the same chip and restarts the full delay for a different chip", async () => {
    reset();
    await using screen = await render(dockFor("switch"));
    using _timers = fakeTimers();
    const first = screen.getByRole("button", { name: /SQLite/ });
    await first.click();
    await first.click();
    await expect.element(first).toHaveAttribute("aria-pressed", "false");
    await advance(3000);
    await first.click();
    await advance(2000);
    await startTimedPick(screen.getByRole("button", { name: /Postgres/ }));
    await advance(2999);
    expect(state.commands).toEqual([]);
    await advance(1);
    expect(state.commands).toHaveLength(1);
    expect(state.commands[0]?.[2]).toMatchObject({ answers: { q1: "Postgres" } });
  });

  it("counts down and submits a pick with details open", async () => {
    reset();
    await using screen = await render(dockFor("expanded"));
    using _timers = fakeTimers();
    await screen.getByRole("button", { name: "Details" }).click();
    const chip = screen.getByRole("button", { name: /SQLite/ });
    await startTimedPick(chip);
    await expect.element(chip).toHaveAccessibleName(/Undo.*3s/);
    await advance(3000);
    expect(state.commands).toHaveLength(1);
    expect(state.commands[0]?.[2]).toMatchObject({
      requestId: "expanded",
      answers: { q1: "SQLite" },
    });
  });

  it("keeps the pick manual after note focus, details, multi-select or Off", async () => {
    reset();
    await using screen = await render(dockFor("focus"));
    using _timers = fakeTimers();
    const chip = screen.getByRole("button", { name: /SQLite/ });
    await chip.click();
    await screen.getByRole("textbox").click();
    await expect.element(chip).toHaveAttribute("aria-pressed", "true");
    await screen.rerender(dockFor("details"));
    for (const name of ["Details", "Hide details"]) {
      await startTimedPick(chip);
      await expect.element(chip).toHaveAccessibleName(/Undo.*3s/);
      await screen.getByRole("button", { name, exact: true }).click();
      await advance(3000);
      expect(state.commands).toEqual([]);
      await expect.element(chip).toHaveAttribute("aria-pressed", "true");
      await chip.click();
    }
    await screen.rerender(dockFor("many", true));
    await chip.click();
    await screen.rerender(dockFor("off"));
    localStorage.setItem("t3code.quickAnswerDelay", "0");
    try {
      await chip.click();
      await advance(5000);
      expect(state.commands).toEqual([]);
      await screen.getByRole("button", { name: "Submit" }).click();
      expect(state.commands[0]?.[2]).toMatchObject({ requestId: "off", answers: { q1: "SQLite" } });
    } finally {
      localStorage.removeItem("t3code.quickAnswerDelay");
    }
  });

  it("keeps a thread chip and note in the inbox and submits only on Enter", async () => {
    reset();
    await page.viewport(375, 800);
    const item = question("dock", "web", 10, { revision: 3 });
    const dock = () => (
      <ThreadQuestionDock
        threadRef={{ environmentId: laptop, threadId: item.threadId }}
        projectId={item.projectId}
        prompts={[
          {
            ...questionCardPrompt(item),
            origin: "t3_question",
            questions: item.questions.map((q) => ({ ...q, multiSelect: false })),
          },
        ]}
      />
    );
    await using screen = await render(dock());
    const sqlite = screen.getByRole("button", { name: /SQLite/ });
    const input = screen.getByRole("textbox", { name: "Your own answer" });
    await sqlite.click();
    await userEvent.fill(input, "Offline");
    await screen.rerender(<QuestionsView sources={sources(item)} />);
    await expect.element(sqlite).toHaveAttribute("aria-pressed", "true");
    await expect.element(input).toHaveValue("Offline");
    await screen.rerender(dock());
    expect(state.commands).toEqual([]);
    await input.click();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(state.commands).toEqual([
        [
          RESPOND,
          "laptop",
          {
            threadId: "web",
            requestId: "dock",
            answers: { q1: "SQLite\nOffline" },
            expectedRevision: 3,
          },
        ],
      ]),
    );
  });

  it("submits a typed answer", async () => {
    reset();
    await using screen = await render(
      <QuestionsView sources={sources(question("r1", "web", 10))} />,
    );

    await userEvent.fill(screen.getByRole("textbox", { name: "Your own answer" }), "DuckDB");
    await screen.getByRole("button", { name: "Submit" }).click();

    await vi.waitFor(() =>
      expect(state.commands).toEqual([
        [
          RESPOND,
          "laptop",
          { threadId: "web", requestId: "r1", answers: { q1: "DuckDB" }, expectedRevision: 1 },
        ],
      ]),
    );
  });

  it("dismisses a question", async () => {
    reset();
    await using screen = await render(
      <QuestionsView sources={sources(question("r1", "web", 10))} />,
    );

    await screen.getByRole("button", { name: "Dismiss" }).click();

    await vi.waitFor(() =>
      expect(state.commands).toEqual([[DISMISS, "laptop", { threadId: "web", requestId: "r1" }]]),
    );
  });

  it("marks an amended question and drops a pick whose option is gone", async () => {
    reset();
    await using screen = await render(
      <QuestionsView sources={sources(question("r1", "web", 10))} />,
    );
    await screen.getByRole("button", { name: /SQLite/ }).click();
    await expect
      .element(screen.getByRole("button", { name: /SQLite/ }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(screen.getByText("Updated")).not.toBeInTheDocument();

    const amended = question("r1", "web", 10, {
      revision: 2,
      amendNote: "SQLite is not an option on this host",
      questions: [
        {
          id: "q1",
          header: "Pick for r1",
          question: "Which database for r1?",
          options: [
            { label: "Postgres", description: "Server" },
            { label: "MySQL", description: "Server" },
          ],
        },
      ],
    });
    await screen.rerender(<QuestionsView sources={sources(amended)} />);

    await expect.element(screen.getByText("Updated")).toBeVisible();
    await expect.element(screen.getByText("SQLite is not an option on this host")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /SQLite/ })).not.toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Submit" })).toBeDisabled();

    await screen.getByRole("button", { name: /MySQL/ }).click();
    await screen.getByRole("button", { name: "Submit" }).click();
    await vi.waitFor(() =>
      expect(state.commands).toEqual([
        [
          RESPOND,
          "laptop",
          { threadId: "web", requestId: "r1", answers: { q1: "MySQL" }, expectedRevision: 2 },
        ],
      ]),
    );
  });

  it("asks to check the question again when the server says it was updated", async () => {
    reset();
    state.failWith = "The question was updated. Read it again before you answer.";
    await using screen = await render(
      <QuestionsView sources={sources(question("r1", "web", 10))} />,
    );

    await screen.getByRole("button", { name: /Postgres/ }).click();
    await screen.getByRole("button", { name: "Submit" }).click();

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("The agent changed this question. Check it and submit again.");
    await expect.element(screen.getByText("Updated")).toBeVisible();
  });

  it("sends each answer and dismissal to the environment of its own question", async () => {
    reset();
    await using screen = await render(<QuestionsView sources={twoEnvironments()} />);

    await card(screen, "r2")
      .getByRole("button", { name: /SQLite/ })
      .click();
    await card(screen, "r2").getByRole("button", { name: "Submit" }).click();
    await card(screen, "r1").getByRole("button", { name: "Dismiss" }).click();

    await vi.waitFor(() =>
      expect(state.commands).toEqual([
        [
          RESPOND,
          "server",
          { threadId: "api", requestId: "r2", answers: { q1: "SQLite" }, expectedRevision: 1 },
        ],
        [DISMISS, "laptop", { threadId: "web", requestId: "r1" }],
      ]),
    );
  });

  it("shows a read-only card where the connection cannot operate", async () => {
    reset();
    state.readOnly = new Set(["server"]);
    await using screen = await render(<QuestionsView sources={twoEnvironments()} />);

    const readOnly = card(screen, "r2");
    await expect
      .element(readOnly.getByText("This connection cannot change threads or projects."))
      .toBeVisible();
    await expect.element(readOnly.getByRole("button", { name: /SQLite/ })).toBeDisabled();
    await expect.element(readOnly.getByRole("button", { name: "Dismiss" })).toBeDisabled();
    await expect.element(readOnly.getByRole("button", { name: "Submit" })).toBeDisabled();
    await expect.element(readOnly.getByRole("textbox", { name: "Your own answer" })).toBeDisabled();

    const writable = card(screen, "r1");
    await expect
      .element(writable.getByText("This connection cannot change threads or projects."))
      .not.toBeInTheDocument();
    await expect.element(writable.getByRole("button", { name: "Dismiss" })).toBeEnabled();
  });

  it("says when no question is open", async () => {
    reset();
    await using screen = await render(<QuestionsView sources={sources()} />);

    await expect.element(screen.getByText("No open questions")).toBeVisible();
    await expect.element(screen.getByTestId("question-card")).not.toBeInTheDocument();
  });
});

describe("QuestionsView at phone width", () => {
  it("wraps the age to its own line without a leading separator", async () => {
    reset();
    await page.viewport(375, 800);
    const model = "claude-opus-5-5-with-a-long-experimental-model-name-for-the-test";
    await using screen = await render(
      <QuestionsView sources={sources(question("r1", "web", 10, { model }))} />,
    );

    const age = screen.getByTestId("question-thread-age");
    await expect.element(age).toBeVisible();
    const modelText = screen.getByText(`Claude · ${model}`).element();
    const ageBox = age.element().getBoundingClientRect();
    // The model line truncates, so the age moved to the next line.
    expect(ageBox.top).toBeGreaterThan(modelText.getBoundingClientRect().top);
    expect(ageBox.left).toBe(age.element().parentElement!.getBoundingClientRect().left);
    expect(age.element().textContent).not.toMatch(/^\s*·/);
    expect(age.element().parentElement!.textContent).toContain(`Claude · ${model}\u00a0·`);
  });
});
