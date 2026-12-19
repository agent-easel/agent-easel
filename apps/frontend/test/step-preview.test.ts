import { expect, it } from "vite-plus/test";
import type {
  RunJoinMark,
  RunStep,
  RunStepAttentionOwner,
  RunStepSummary,
} from "@agent-easel/contracts";
import type { StepLabelRun } from "../src/step-label.ts";
import { stepPreview, stepSummary } from "../src/step-preview.ts";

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

it("active and attention steps come first, then the others in traversal order, then the ending", () => {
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
  expect(result).toStrictEqual(["Spec", "Tickets", "Griller", "Designer", "Docs", "Ending"]);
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
    ["Ending", "Not reached"],
  ]);
});

it("each state reads in words", () => {
  // Arrange
  const states = [
    "finished",
    "notReached",
    "working",
    "waiting",
    "needsInput",
    "problem",
    "stopped",
  ];
  const items = states.map((state) => step(`S ${state}`, state as RunStep["state"]));

  // Act
  const { entries } = stepPreview(run(items, { end: null }));

  // Assert
  expect(Object.fromEntries(entries.map((entry) => [entry.marker, entry.state]))).toStrictEqual({
    finished: "Finished",
    notReached: "Not reached",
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

it("the list is capped at 8 entries and counts the rest as +N more", () => {
  // Arrange
  const items = Array.from({ length: 12 }, (_, index) => step(`Step ${index}`, "notReached"));
  const source = run([...items.slice(0, 11), step("Late", "working")]);

  // Act
  const { entries, more } = stepPreview(source);

  // Assert
  expect(entries).toHaveLength(8);
  expect(more).toBe(5);
  expect(entries[0]?.name).toBe("Late");
  expect(entries.at(-1)?.name).toBe("Ending");
});

it("exactly 8 entries show no +N more", () => {
  // Arrange
  const items = Array.from({ length: 7 }, (_, index) => step(`Step ${index}`, "finished"));

  // Act
  const { entries, more } = stepPreview(run(items));

  // Assert
  expect(entries).toHaveLength(8);
  expect(more).toBe(0);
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
  });
  expect(summary).toBe("Needs input: Review. 1 needs input");
});

it("the ending shows its name when reached and the settled manually and no result cases", () => {
  // Arrange
  const items = [step("Spec", "finished")];
  const reached = run(items, { end: { state: "reached" }, endingName: "merged" });
  const manual = run(items, { end: { state: "settledManually" } });
  const none = run(items, { end: { state: "noResult" } });
  const open = run(items);

  // Act
  const endings = [reached, manual, none, open].map((source) => stepPreview(source).entries.at(-1));

  // Assert
  expect(endings.map((entry) => [entry?.marker, entry?.name, entry?.state])).toStrictEqual([
    ["endReached", "merged", "Ending"],
    ["endSettledManually", "Settled manually", "Ending"],
    ["endOpen", "No result", "Ending"],
    ["endOpen", "Ending", "Not reached"],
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
  expect(result).toStrictEqual({ entries: [], more: 0 });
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
