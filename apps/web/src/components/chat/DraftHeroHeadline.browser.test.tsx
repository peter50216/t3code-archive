import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import * as DateTime from "effect/DateTime";
import {
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ThreadId,
  WS_METHODS,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The draft route loads ChatView lazily; importing it here keeps its first transform out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { buildThreadRouteParams } from "~/threadRoutes";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

it("starting without a project moves focus to the newly mounted No project trigger", async () => {
  const scratchProjectId = ProjectId.make("project-scratch");
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: scratchProjectId, title: "scratch" }],
    scratchWorkspaceRoot: "/workspace/scratch",
  });
  using _scratchRpc = answerRpc(WS_METHODS.projectsEnsureScratch, () =>
    Effect.succeed({ projectId: scratchProjectId }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });

  const emptyDraft = DraftId.make("draft-scratch-focus-empty");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), emptyDraft);

  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${emptyDraft}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  const startScratchButton = page.getByRole("button", { name: "or start without a project" });
  await expect.element(startScratchButton).toBeVisible();
  startScratchButton.element().focus();
  await userEvent.keyboard("{Enter}");

  await expect
    .element(page.getByRole("heading", { name: "What should we work on?" }))
    .toBeVisible();
  await vi.waitFor(() => {
    const trigger = document.querySelector<HTMLElement>("[data-draft-project-trigger]");
    expect(trigger?.textContent).toBe("No project");
    expect(document.activeElement).toBe(trigger);
  });
  await expect.element(page.getByRole("combobox", { name: "No project" })).toHaveFocus();
});

it("lays a right-to-left project name out right to left in the project tooltip", async () => {
  const rtlProjectId = ProjectId.make("project-rtl");
  const projectTitle = "مشروع لوحة التحكم الرئيسية (النسخة 2)";
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: rtlProjectId, title: projectTitle }],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });

  const draftId = DraftId.make("draft-rtl-project-tooltip");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, rtlProjectId), draftId);

  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const trigger = page.getByRole("combobox", { name: projectTitle });
  await expect.element(trigger).toBeVisible();
  await trigger.hover();

  const tooltip = page.getByText(projectTitle, { exact: true }).last();
  await vi.waitFor(() => {
    expect(tooltip.element().closest("[data-slot='tooltip-popup']")).not.toBeNull();
  });
  expect(tooltip.element().closest("[dir]")?.getAttribute("dir")).toBe("rtl");
});

it("attaches a recent project thread to an unsent draft without opening the old thread", async () => {
  const source = threadWithHistory("stock decisions", 2);
  using _environment = installFakeEnvironment([source]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make("draft-project-return");
  const store = useComposerDraftStore.getState();
  store.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);
  store.setPrompt(draftId, "Continue here");
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await page.getByRole("button", { name: "Recent threads", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: "Attach to chat", exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: "Attach to chat", exact: true }).click();
  await vi.waitFor(() => {
    const draft = store.getComposerDraft(draftId);
    expect(draft?.prompt).toContain("Continue here");
    expect(draft?.threadContexts.map((record) => record.threadId)).toEqual([source.id]);
    expect(router.state.location.pathname).toBe(`/draft/${draftId}`);
  });
});

it("opens the project chat without a turn and pins an existing conversation without sending", async () => {
  const source = threadWithHistory("Research notes", 2);
  const base = threadWithHistory("Project chat", 2);
  const run = base.runs[1]!;
  const progress: OrchestrationV2Subagent = {
    id: NodeId.make("venue-work"),
    threadId: base.id,
    runId: run.id,
    parentNodeId: NodeId.make("main"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: run.providerInstanceId,
    providerThreadId: null,
    childThreadId: ThreadId.make("venues"),
    nativeTaskRef: null,
    prompt: "Check venues",
    title: "Venues",
    model: run.modelSelection.model,
    status: "running",
    projectWork: true,
    progress: "Room B is available",
    result: null,
    startedAt: run.requestedAt,
    completedAt: null,
    updatedAt: run.requestedAt,
  };
  const finished = DateTime.add(run.requestedAt, { minutes: 2 });
  const chat = {
    ...base,
    projectChat: {
      focus: "Choose a venue for the next session",
      pinnedThreadIds: [progress.childThreadId!],
    },
    subagents: [
      progress,
      {
        ...progress,
        id: NodeId.make("archived-work"),
        childThreadId: ThreadId.make("archived"),
        title: "Archived",
        status: "completed" as const,
        completedAt: run.requestedAt,
      },
      {
        ...progress,
        id: NodeId.make("failed-work"),
        childThreadId: ThreadId.make("travel"),
        title: "Travel",
        status: "failed" as const,
        completedAt: run.requestedAt,
      },
      {
        ...progress,
        id: NodeId.make("date-work"),
        childThreadId: ThreadId.make("dates"),
        title: "Dates",
        status: "completed" as const,
        result: "Saturday is best",
        completedAt: finished,
        updatedAt: finished,
      },
    ],
  };
  const other = Array.from({ length: 9 }, (_, index) => threadWithHistory(`Unrelated ${index}`, 1));
  const workers = ["venues", "dates", "travel"].map((id) => ({
    ...threadWithHistory(id, 1),
    providerSubagentOf: chat.id,
  }));
  using _environment = installFakeEnvironment([...other, source, chat, ...workers], {
    acceptCommands: true,
    settings: {
      projectSettingsOverrides: {
        [PROJECT_ID]: {
          projectMemory: {
            decisions: [
              { id: "venue", decision: "Use room B", createdAt: "2026-01-01T00:00:00.000Z" },
            ],
            links: [],
          },
        },
      },
    },
  });
  const task = {
    id: "audit",
    title: "Audit",
    projectId: PROJECT_ID,
    enabled: true,
    schedule: { type: "interval", everyMs: 60000 },
    lastRunStatus: "failed",
    nextRunAt: null,
  };
  using _checks = answerRpc(WS_METHODS.scheduledTasksSubscribe, () =>
    Stream.make({
      tasks: [
        task,
        { ...task, enabled: false },
        { ...task, projectId: "other" },
        { ...task, blockedByPolicy: "blocked" },
      ],
    }).pipe(Stream.concat(Stream.never)),
  );
  const mutate = vi.fn(() => Effect.void);
  using _mutations = answerRpc(WS_METHODS.projectsMutate, mutate);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make("draft-project-chat");
  const store = useComposerDraftStore.getState();
  store.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);
  store.setPrompt(draftId, "A separate draft");
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _restore = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1400, 920);
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect
    .element(page.getByRole("button", { name: "Start project chat" }))
    .not.toBeInTheDocument();
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams(scopeThreadRef(ENVIRONMENT_ID, base.id)),
  });
  await expect.element(page.getByText("Choose a venue for the next session")).toBeVisible();
  await expect.element(page.getByText("Room B is available").first()).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Dates.*Saturday is best/ })).toBeVisible();
  const panel = page.getByRole("complementary", { name: "Coordinator" });
  const toggle = (name: string) => panel.getByRole("button", { name, exact: true });
  for (const name of [/Scheduled Checks.*1 failed/, /Decisions.*1/, /Links.*0/]) {
    await expect
      .element(panel.getByRole("button", { name }))
      .toHaveAttribute("aria-expanded", "false");
  }
  await panel.getByRole("button", { name: /Decisions/ }).click();
  await expect.element(panel.getByText("Use room B")).toBeVisible();
  await toggle("Edit").click();
  await expect.element(panel.getByRole("textbox", { name: "Decision" })).toHaveValue("Use room B");
  await toggle("Cancel").click();
  await toggle("Add decision").click();
  await panel.getByRole("textbox", { name: "Decision" }).fill("Invite speakers");
  await toggle("Save").click();
  await vi.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: PROJECT_ID,
        projectMemory: { type: "addDecision", decision: "Invite speakers" },
      }),
    ),
  );
  await toggle("Delete").click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await vi.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: PROJECT_ID,
        projectMemory: { type: "removeDecision", id: "venue" },
      }),
    ),
  );
  await panel.getByRole("button", { name: /Links/ }).click();
  await toggle("Add link").click();
  await panel.getByRole("textbox", { name: "Label" }).fill("Venue");
  await panel.getByRole("textbox", { name: "URL" }).fill("https://example.org");
  await toggle("Save").click();
  await vi.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        projectMemory: { type: "addLink", label: "Venue", url: "https://example.org" },
      }),
    ),
  );
  await toggle("Close").click();
  const progressButton = page.getByRole("button", { name: /^Progress/ });
  await expect
    .element(progressButton)
    .toHaveAccessibleName("Progress, In progress 1, Completed 1, Stopped 1");
  expect(progressButton.element().querySelectorAll("svg")).toHaveLength(3);
  await progressButton.click();
  await panel
    .getByRole("article")
    .filter({ hasText: "Dates" })
    .getByRole("button", { name: "Settle thread" })
    .click();
  await expect
    .element(page.getByRole("button", { name: /Dates.*Saturday is best/ }))
    .not.toBeInTheDocument();
  await expect.element(toggle("Settled (1)")).toHaveAttribute("aria-expanded", "false");
  await expect.element(panel.getByRole("link", { name: "Dates" })).not.toBeInTheDocument();
  await toggle("Close").click();
  await expect.element(progressButton).toHaveAccessibleName("Progress, In progress 1, Stopped 1");
  await progressButton.click();
  await toggle("Settled (1)").click();
  await toggle("Un-settle thread").click();
  await expect.element(page.getByRole("button", { name: /Dates.*Saturday is best/ })).toBeVisible();
  await toggle("Settle finished").click();
  await expect.element(toggle("Settled (2)")).toHaveAttribute("aria-expanded", "false");
  await expect.element(panel.getByRole("link", { name: "Venues" })).toBeVisible();
  await page.getByRole("button", { name: "Coordinator settings" }).click();
  const settings = page.getByRole("dialog");
  const worker = settings.getByRole("button", { name: /^Worker/ });
  await expect.element(worker.getByText("GPT-5.4", { exact: true })).toBeVisible();
  await worker.click();
  await settings.getByRole("combobox", { name: "Add model for Worker" }).click();
  await page.getByRole("option", { name: /GPT-5.5/i }).click();
  await settings.getByRole("button", { name: /Move GPT-5.5 up/i }).click();
  await expect.element(worker.getByText("GPT-5.5 → GPT-5.4")).toBeVisible();
  await settings.getByRole("button", { name: "Reset to default" }).click();
  await expect.element(worker.getByText("GPT-5.4", { exact: true })).toBeVisible();
  await expect
    .element(settings.getByRole("button", { name: "Coordinator defaults" }))
    .toBeVisible();
  await settings.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("searchbox", { name: "Search threads" }).fill("research");
  await page.getByRole("button", { name: "Pin to coordinator" }).last().click();
  await vi.waitFor(() => {
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "thread.metadata.update",
        threadId: chat.id,
        projectChat: { ...chat.projectChat, pinnedThreadIds: [source.id] },
      }),
    );
  });
  await page.viewport(390, 844);
  await expect.element(progressButton).toHaveAccessibleName("Progress, In progress 1");
  expect(progressButton.element().querySelectorAll("svg")).toHaveLength(1);
  await page.getByRole("button", { name: "Coordinator settings" }).click();
  await expect
    .element(settings.getByRole("textbox"))
    .toHaveValue("Choose a venue for the next session");
  await settings.getByRole("button", { name: "Cancel" }).click();
  await progressButton.click();
  await expect
    .element(page.getByRole("dialog").getByText("Choose a venue for the next session"))
    .toBeVisible();
  await expect
    .element(page.getByRole("dialog").getByRole("button", { name: "Questions", exact: true }))
    .not.toBeInTheDocument();
  expect(dispatchedCommands().some((cmd) => cmd.type === "message.dispatch")).toBe(false);
  expect(store.getComposerDraft(draftId)?.prompt).toBe("A separate draft");
});

it.each([true, false])(
  "keeps Staff memory actions with their owner (explicit scope: %s)",
  async (scoped) => {
    const staff = ProjectId.make("t3:staff:events");
    const chat = { ...threadWithHistory("Events", 1), projectId: staff, projectChat: {} };
    const venue = { id: "venue", decision: "Use room B", createdAt: "2026-01-01T00:00:00.000Z" };
    const guide = { id: "guide", label: "Staff guide", url: "https://example.org/guide" };
    using _environment = installFakeEnvironment([chat], {
      acceptCommands: true,
      extraProjects: [{ id: staff, title: "Events" }],
      settings: {
        projectSettingsOverrides: {
          [staff]: {
            scopedProjectIds: scoped ? [PROJECT_ID] : [],
            projectMemory: { decisions: [venue], links: [guide] },
          },
          [PROJECT_ID]: {
            projectMemory: {
              decisions: [
                { ...venue, id: "copy", rationale: "Duplicate" },
                { ...venue, decision: "Bring chairs" },
              ],
              links: [
                { ...guide, id: "copy", label: "Duplicate" },
                { ...guide, label: "Map", url: "https://example.org/map" },
              ],
            },
          },
        },
      },
    });
    using _checks = answerRpc(WS_METHODS.scheduledTasksSubscribe, () => Stream.never);
    const mutate = vi.fn(() => Effect.void);
    using _mutations = answerRpc(WS_METHODS.projectsMutate, mutate);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _restore = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    await page.viewport(1400, 920);
    const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
    await router.load();
    await using _app = await render(<AppRoot router={router} />, { router: false });
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(ENVIRONMENT_ID, chat.id)),
    });
    const panel = page.getByRole("complementary", { name: "Coordinator" });
    const button = (name: string) => panel.getByRole("button", { name, exact: true });
    await panel.getByRole("button", { name: scoped ? /Decisions.*2/ : /Decisions.*1/ }).click();
    await panel.getByRole("button", { name: scoped ? /Links.*2/ : /Links.*1/ }).click();
    await expect.element(panel.getByText("Use room B")).toBeVisible();
    await expect.element(panel.getByText("Staff guide")).toBeVisible();
    await expect.element(panel.getByText("Duplicate")).not.toBeInTheDocument();
    if (!scoped) return;
    await expect.element(panel.getByText("Bring chairs")).toBeVisible();
    await expect.element(panel.getByText("Map", { exact: true })).toBeVisible();
    expect(panel.getByText("Bring chairs").element().parentElement?.textContent).toContain(
      "render",
    );
    expect(panel.getByText("Staff guide").element().parentElement?.textContent).toContain("Events");
    await button("Edit").nth(1).click();
    const field = panel.getByRole("textbox", { name: "Decision" });
    await expect.element(field).toHaveValue("Bring chairs");
    await field.fill("Bring tables");
    await button("Save").click();
    await vi.waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: PROJECT_ID,
          projectMemory: { type: "updateDecision", id: "venue", decision: "Bring tables" },
        }),
      ),
    );
    await button("Delete").last().click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await vi.waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: PROJECT_ID,
          projectMemory: { type: "removeLink", id: "guide" },
        }),
      ),
    );
    await button("Add decision").click();
    await field.fill("Book lunch");
    await button("Save").click();
    await vi.waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: staff,
          projectMemory: { type: "addDecision", decision: "Book lunch" },
        }),
      ),
    );
    await button("Add link").click();
    await panel.getByRole("textbox", { name: "Label" }).fill("Menu");
    await panel.getByRole("textbox", { name: "URL" }).fill("https://example.org/menu");
    await button("Save").click();
    await vi.waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: staff,
          projectMemory: { type: "addLink", label: "Menu", url: "https://example.org/menu" },
        }),
      ),
    );
  },
);
