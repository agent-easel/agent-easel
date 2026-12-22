import { expect, it } from "vite-plus/test";
import type {
  RunJoinMark,
  RunStep,
  RunStepAttentionOwner,
  RunStepSummary,
} from "@agent-easel/contracts";
import type { StepLabelRun } from "../src/step-label.ts";
import { previewStatus, stepPreview, stepSummary } from "../src/step-preview.ts";

const step = (name: string, state: RunStep["state"], extra: Partial<RunStep> = {}): RunStep => ({
  blockId: name.toLowerCase().replaceAll(" ", "-"),
  name,
  state,
  ...extra,
});

const join = (name: string, arrived: number, expected: number): RunJoinMark => ({
  blockId: name.toLowerCase(),
  name,
  state: "joinWaiting",
  arrived,
  expected,
});

const run = (
  items: RunStepSummary["items"],
  options: {
    end?: RunStepSummary["end"];
    attentionOwner?: RunStepAttentionOwner;
    lifecycle?: StepLabelRun["lifecycle"];
    endingName?: string;
  } = {},
): StepLabelRun => ({
  lifecycle: options.lifecycle ?? "active",
  settledReason: null,
  result: options.endingName === undefined ? null : { endingName: options.endingName },
  steps: {
    items,
    end: options.end === undefined ? { state: "open" } : options.end,
    ...(options.attentionOwner === undefined ? {} : { attentionOwner: options.attentionOwner }),
  },
});

const names = (source: StepLabelRun) => stepPreview(source).entries.map((entry) => entry.name);

it("active and attention steps come first, then the others in traversal order, without the steps not reached", () => {
  // Arrange
  const items = [
    step("Griller", "finished"),
    step("Designer", "notReached"),
    step("Spec", "working"),
    step("Tickets", "needsInput"),
    step("Docs", "stopped"),
  ];

  // Act
  const result = names(run(items, { attentionOwner: { index: 3, state: "needsInput" } }));

  // Assert
  expect(result).toStrictEqual(["Spec", "Tickets", "Griller", "Docs"]);
});

it("a Join mark in progress counts as active and shows its arrivals", () => {
  // Arrange
  const items = [step("Finish", "finished"), join("Review", 1, 2)];

  // Act
  const { entries } = stepPreview(run(items));

  // Assert
  expect(entries.map(({ name, state }) => [name, state])).toStrictEqual([
    ["Review", "1 of 2 arrived"],
    ["Finish", "Finished"],
  ]);
});

it("each state reads in words", () => {
  // Arrange
  const states = ["finished", "working", "waiting", "needsInput", "problem", "stopped"];
  const items = states.map((state) => step(`S ${state}`, state as RunStep["state"]));

  // Act
  const { entries } = stepPreview(run(items, { end: null }));

  // Assert
  expect(Object.fromEntries(entries.map((entry) => [entry.marker, entry.state]))).toStrictEqual({
    finished: "Finished",
    working: "Working",
    waiting: "Waiting",
    needsInput: "Needs input",
    problem: "Problem",
    stopped: "Stopped",
  });
});

it("the state adds the visit count above 1, the queued count and the arrivals", () => {
  // Arrange
  const items = [
    step("Reviewer", "working", { visits: 3, queued: 2 }),
    step("Again", "finished", { visits: 1 }),
  ];

  // Act
  const { entries } = stepPreview(run(items));

  // Assert
  expect(entries.slice(0, 2).map((entry) => entry.state)).toStrictEqual([
    "Working · visit 3 · 2 queued",
    "Finished",
  ]);
});

it("a Subflow step shows its active path and the inner visit count", () => {
  // Arrange
  const items = [
    step("Spec to merge", "working", {
      visits: 2,
      inner: { path: ["Nested", "Code Reviewer"], visits: 3 },
    }),
    step("Other flow", "working", { inner: { path: ["Reviewer"] }, visits: 4 }),
  ];

  // Act
  const { entries } = stepPreview(run(items));

  // Assert
  expect(entries.slice(0, 2).map(({ name, state }) => [name, state])).toStrictEqual([
    ["Spec to merge › Nested › Code Reviewer", "Working · visit 3"],
    ["Other flow › Reviewer", "Working"],
  ]);
});

const finishedSteps = (length: number) =>
  Array.from({ length }, (_, index) => step(`Step ${index}`, "finished"));

it("the list is capped at 8 rows, and +N more leaves out the steps not reached", () => {
  // Arrange
  const items = [step("Unreached", "notReached"), ...finishedSteps(11), step("Late", "working")];

  // Act
  const { entries, more, notReached } = stepPreview(run(items));

  // Assert
  expect(entries).toHaveLength(8);
  expect(entries[0]?.name).toBe("Late");
  expect(entries.at(-1)?.name).toBe("Step 6");
  expect(more).toBe(4);
  expect(notReached).toBe("2 steps not reached");
});

it("an open ending takes no place in the limit of 8, and a closed one does and stays last", () => {
  // Arrange
  const open = run(finishedSteps(8));
  const reached = run(finishedSteps(8), { end: { state: "reached" }, endingName: "merged" });

  // Act
  const previews = [open, reached].map((source) => stepPreview(source));

  // Assert
  expect(
    previews.map(({ entries, more }) => [entries.length, entries.at(-1)?.name, more]),
  ).toStrictEqual([
    [8, "Step 7", 0],
    [8, "merged", 1],
  ]);
});

it("steps not reached and an open ending fold into one count", () => {
  // Arrange
  const unreached = [step("Docs", "notReached"), step("Release", "notReached")];
  const sources = [
    run([step("Spec", "working"), ...unreached]),
    run([step("Spec", "working"), ...unreached], { end: null }),
    run([step("Spec", "working")]),
    run([step("Spec", "working")], { end: null }),
    run([step("Spec", "finished"), ...unreached], {
      lifecycle: "settled",
      end: { state: "noResult" },
    }),
    run([step("Docs", "notReached")], { end: null }),
  ];

  // Act
  const folded = sources.map((source) => {
    const { entries, notReached } = stepPreview(source);
    return [entries.map((entry) => entry.name), notReached];
  });

  // Assert
  expect(folded).toStrictEqual([
    [["Spec"], "3 steps not reached"],
    [["Spec"], "2 steps not reached"],
    [["Spec"], "1 step not reached"],
    [["Spec"], null],
    [["Spec", "No result"], "2 steps not reached"],
    [[], "1 step not reached"],
  ]);
});

it("a row drops a state word the status line shows and keeps its visit and queued count", () => {
  // Arrange
  const source = run(
    [
      step("Review", "needsInput", { visits: 12 }),
      step("Docs", "needsInput"),
      step("Spec", "working", { visits: 2 }),
      step("Checks", "problem"),
      step("Griller", "finished", { visits: 3 }),
      step("Release", "stopped"),
      join("Merge", 1, 2),
    ],
    { attentionOwner: { index: 0, state: "needsInput" } },
  );

  // Act
  const rows = stepPreview(source, ["needsInput"]).entries.map((entry) => [
    entry.name,
    entry.state,
    entry.showsWord,
  ]);

  // Assert
  expect(rows).toStrictEqual([
    ["Review", "visit 12", false],
    ["Docs", "", false],
    ["Spec", "Working · visit 2", true],
    ["Checks", "Problem", true],
    ["Merge", "1 of 2 arrived", true],
    ["Griller", "Finished · visit 3", true],
    ["Release", "Stopped", true],
  ]);
});

it("Problem, Working and Waiting are dropped the same way", () => {
  // Arrange
  const items = [
    step("Checks", "problem", { visits: 2 }),
    step("Spec", "working", { queued: 2 }),
    step("Release", "waiting"),
  ];

  // Act
  const states = (["problem", "working", "waiting"] as const).map((named) =>
    stepPreview(run(items), [named]).entries.map((entry) => entry.state),
  );

  // Assert
  expect(states).toStrictEqual([
    ["visit 2", "Working · 2 queued", "Waiting"],
    ["Problem · visit 2", "2 queued", "Waiting"],
    ["Problem · visit 2", "Working · 2 queued", ""],
  ]);
});

it("an attention badge replaces Working, Waiting and Idle but not Settled, finished or stale", () => {
  // Arrange
  const calm = { needsInput: false, problem: false };
  const needsInput = { needsInput: true, problem: false };
  const both = { needsInput: true, problem: true };
  const activities = ["working", "waiting", "idle", "settled", "finished", "stale"] as const;

  // Act
  const shown = (attention: typeof calm) =>
    activities.map((activity) => {
      const status = previewStatus(activity, attention);
      return [status.showActivity, status.named];
    });

  // Assert
  expect(shown(calm)).toStrictEqual([
    [true, ["working"]],
    [true, ["waiting"]],
    [true, []],
    [true, []],
    [true, []],
    [true, []],
  ]);
  expect(shown(needsInput)).toStrictEqual([
    [false, ["needsInput"]],
    [false, ["needsInput"]],
    [false, ["needsInput"]],
    [true, ["needsInput"]],
    [true, ["needsInput"]],
    [true, ["needsInput"]],
  ]);
  expect(previewStatus("waiting", both)).toStrictEqual({
    showActivity: false,
    named: ["needsInput", "problem"],
  });
});

it("the attention owner is marked as owned", () => {
  // Arrange
  const items = [step("Designer", "needsInput"), step("Spec", "needsInput")];

  // Act
  const { entries } = stepPreview(
    run(items, { attentionOwner: { index: 1, state: "needsInput" } }),
  );

  // Assert
  expect(entries.filter((entry) => entry.owned).map((entry) => entry.name)).toStrictEqual(["Spec"]);
});

it("a Problem step owning a Needs input badge is listed and summarized by the input it needs", () => {
  // Arrange
  const items = [step("Stage", "problem", { inner: { path: ["Review"] } })];
  const owned = run(items, { attentionOwner: { index: 0, state: "needsInput" } });

  // Act
  const { entries } = stepPreview(owned);
  const summary = stepSummary(owned);

  // Assert
  expect(entries[0]).toStrictEqual({
    key: "stage",
    marker: "needsInput",
    owned: true,
    name: "Stage › Review",
    state: "Needs input",
    showsWord: true,
  });
  expect(summary).toBe("Needs input: Review. 1 needs input");
});

it("a closed ending keeps its row, and an open one has none", () => {
  // Arrange
  const items = [step("Spec", "finished")];
  const reached = run(items, { end: { state: "reached" }, endingName: "merged" });
  const manual = run(items, { end: { state: "settledManually" } });
  const none = run(items, { end: { state: "noResult" } });
  const unnamed = run(items, { end: { state: "reached" } });
  const open = run(items);

  // Act
  const endings = [reached, manual, none, unnamed, open].map((source) =>
    stepPreview(source).entries.at(-1),
  );

  // Assert
  expect(endings.map((entry) => [entry?.marker, entry?.name, entry?.state])).toStrictEqual([
    ["endReached", "merged", "Ending"],
    ["endSettledManually", "Settled manually", "Ending"],
    ["endOpen", "No result", "Ending"],
    ["endReached", "Ending", "Ending"],
    ["finished", "Spec", "Finished"],
  ]);
});

it("a Run with no ending summary lists steps only", () => {
  // Arrange
  const source = run([step("Spec", "working")], { end: null });

  // Act
  const result = names(source);

  // Assert
  expect(result).toStrictEqual(["Spec"]);
});

it("a Run without steps has an empty preview", () => {
  // Act
  const result = stepPreview(run([], { end: null }));

  // Assert
  expect(result).toStrictEqual({ entries: [], more: 0, notReached: null });
});

it("the summary names the current step and counts the finished and attention steps", () => {
  // Arrange
  const items = [
    step("Griller", "finished"),
    step("Spec", "finished"),
    step("Docs", "finished"),
    step("Designer", "needsInput"),
    step("Tickets", "working"),
  ];

  // Act
  const summary = stepSummary(run(items));

  // Assert
  expect(summary).toBe("Working: Tickets. 3 finished, 1 needs input");
});

it("the summary leads with the attention owner and never prints a step x of y count", () => {
  // Arrange
  const items = [step("Griller", "finished"), step("Tickets", "problem"), step("Spec", "working")];

  // Act
  const summary = stepSummary(run(items, { attentionOwner: { index: 1, state: "problem" } }));

  // Assert
  expect(summary).toBe("Problem: Tickets. 1 finished, 1 problem");
  expect(summary).not.toMatch(/\d+ of \d+|\d+\/\d+/);
});

it("the summary names a waiting step, parallel steps, a visit and a Join", () => {
  // Arrange
  const waiting = run([step("Wait for release", "waiting")]);
  const parallel = run([step("Spec", "working"), step("Docs", "working")]);
  const visited = run([step("Reviewer", "working", { visits: 2 })]);
  const joined = run([step("Finish", "finished"), join("Review", 1, 2)]);

  // Act
  const summaries = [waiting, parallel, visited, joined].map(stepSummary);

  // Assert
  expect(summaries).toStrictEqual([
    "Waiting: Wait for release",
    "Working: Spec +1",
    "Working: Reviewer 2",
    "Waiting: Review, 1 of 2 arrived. 1 finished",
  ]);
});

it("a settled Run's summary has the counts only, and a Run without steps has none", () => {
  // Arrange
  const settled = run([step("Spec", "finished"), step("Tickets", "stopped")], {
    lifecycle: "settled",
    end: { state: "settledManually" },
  });

  // Act
  const summaries = [settled, run([], { end: null }), run([step("A", "notReached")])].map(
    stepSummary,
  );

  // Assert
  expect(summaries).toStrictEqual(["1 finished, 1 stopped", null, null]);
});
