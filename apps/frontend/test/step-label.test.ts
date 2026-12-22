import { expect, it } from "vite-plus/test";
import type {
  RunJoinMark,
  RunStep,
  RunStepAttentionOwner,
  RunStepSummary,
} from "@agent-easel/contracts";
import { stepLabel, type StepLabelRun } from "../src/step-label.ts";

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
    settledReason?: StepLabelRun["settledReason"];
    endingName?: string;
  } = {},
): StepLabelRun => ({
  lifecycle: options.lifecycle ?? "active",
  settledReason: options.settledReason ?? null,
  result: options.endingName === undefined ? null : { endingName: options.endingName },
  steps: {
    items,
    end: options.end === undefined ? { state: "open" } : options.end,
    ...(options.attentionOwner === undefined ? {} : { attentionOwner: options.attentionOwner }),
  },
});

it("the label names the attention step before the current step", () => {
  // Arrange
  const items = [
    step("Griller", "finished"),
    step("Designer", "needsInput"),
    step("Spec", "working"),
  ];

  // Act
  const label = stepLabel(run(items, { attentionOwner: { index: 1, state: "needsInput" } }));

  // Assert
  expect(label).toStrictEqual({ text: "Designer", tone: "default" });
});

it("a Problem owner is named in the neutral tone", () => {
  // Arrange
  const items = [step("Griller", "finished"), step("Tickets", "problem")];

  // Act
  const label = stepLabel(run(items, { attentionOwner: { index: 1, state: "problem" } }));

  // Assert
  expect(label).toStrictEqual({ text: "Tickets", tone: "default" });
});

it("a Problem step owning a Needs input badge is labelled by the inner Block needing input", () => {
  // Arrange
  const items = [step("Stage", "problem", { inner: { path: ["Review"] } })];

  // Act
  const label = stepLabel(run(items, { attentionOwner: { index: 0, state: "needsInput" } }));

  // Assert
  expect(label).toStrictEqual({ text: "Review", tone: "default" });
});

it("the attention owner is the item at its index, with a Join mark counted among the items", () => {
  // Arrange
  const items = [step("Spec", "needsInput"), join("Review", 1, 2), step("Tickets", "needsInput")];

  // Act
  const label = stepLabel(run(items, { attentionOwner: { index: 2, state: "needsInput" } }));

  // Assert
  expect(label?.text).toBe("Tickets");
});

it("an owner index that names a Join mark or no item is ignored", () => {
  // Arrange
  const items = [step("Spec", "working"), join("Review", 1, 2)];

  // Act
  const labels = [
    stepLabel(run(items, { attentionOwner: { index: 1, state: "needsInput" } })),
    stepLabel(run(items, { attentionOwner: { index: 9, state: "needsInput" } })),
  ];

  // Assert
  expect(labels).toStrictEqual([
    { text: "Spec", tone: "default" },
    { text: "Spec", tone: "default" },
  ]);
});

it("without attention the label names the current step in the default tone", () => {
  // Arrange
  const items = [
    step("Griller", "finished"),
    step("Spec", "working"),
    step("Tickets", "notReached"),
  ];

  // Act
  const label = stepLabel(run(items));

  // Assert
  expect(label).toStrictEqual({ text: "Spec", tone: "default" });
});

it("a Subflow step is named by its inner Block", () => {
  // Arrange
  const items = [
    step("Spec to merge", "working", { inner: { path: ["Nested", "Code Reviewer"] } }),
  ];

  // Act
  const label = stepLabel(run(items));

  // Assert
  expect(label?.text).toBe("Code Reviewer");
});

it("the visit number is added only above 1", () => {
  // Arrange
  const revisited = [step("Code Reviewer", "working", { visits: 3 })];
  const first = [step("Code Reviewer", "working", { visits: 1 })];
  const inner = [
    step("Spec to merge", "working", { visits: 2, inner: { path: ["Code Reviewer"], visits: 3 } }),
  ];

  // Act
  const labels = [revisited, first, inner].map((items) => stepLabel(run(items))?.text);

  // Assert
  expect(labels).toStrictEqual(["Code Reviewer 3", "Code Reviewer", "Code Reviewer 3"]);
});

it("the attention step carries its visit number too", () => {
  // Arrange
  const items = [step("Designer", "needsInput", { visits: 2 })];

  // Act
  const label = stepLabel(run(items, { attentionOwner: { index: 0, state: "needsInput" } }));

  // Assert
  expect(label?.text).toBe("Designer 2");
});

it("parallel working steps show the first plus the others as +N", () => {
  // Arrange
  const two = [step("Spec", "working"), step("Docs", "working"), step("Tickets", "notReached")];
  const three = [step("Spec", "working"), step("Docs", "working"), step("Tests", "working")];

  // Act
  const labels = [two, three].map((items) => stepLabel(run(items))?.text);

  // Assert
  expect(labels).toStrictEqual(["Spec +1", "Spec +2"]);
});

it("a waiting step is the current step when nothing works, and a Join mark when nothing waits", () => {
  // Arrange
  const waiting = [step("Finish", "finished"), step("Wait for release", "waiting")];
  const joined = [step("Finish", "finished"), join("Review", 1, 2)];

  // Act
  const labels = [waiting, joined].map((items) => stepLabel(run(items))?.text);

  // Assert
  expect(labels).toStrictEqual(["Wait for release", "Review · 1 of 2 arrived"]);
});

it("a Run with no current step has no label", () => {
  // Arrange
  const items = [step("Spec", "finished"), step("Tickets", "notReached")];

  // Act
  const label = stepLabel(run(items));

  // Assert
  expect(label).toBeNull();
});

it("settled Runs show the ending name, Settled manually or No result", () => {
  // Arrange
  const items = [step("Spec", "finished")];
  const reached = run(items, {
    lifecycle: "settled",
    end: { state: "reached" },
    endingName: "merged",
  });
  const manual = run(items, { lifecycle: "settled", end: { state: "settledManually" } });
  const none = run(items, { lifecycle: "settled", end: { state: "noResult" } });

  // Act
  const labels = [reached, manual, none].map(stepLabel);

  // Assert
  expect(labels).toStrictEqual([
    { text: "merged", tone: "success" },
    { text: "Settled manually", tone: "default" },
    { text: "No result", tone: "default" },
  ]);
});

it("a settled Run of a Flow without endings still says how it was settled", () => {
  // Arrange
  const items = [step("Tickets", "stopped"), step("Spec", "finished")];
  const manual = run(items, { lifecycle: "settled", end: null, settledReason: "manual" });
  const automatic = run(items, { lifecycle: "settled", end: null, settledReason: "automatic" });

  // Act
  const labels = [manual, automatic].map(stepLabel);

  // Assert
  expect(labels).toStrictEqual([
    { text: "Settled manually", tone: "default" },
    { text: "No result", tone: "default" },
  ]);
});

it("a settled Run takes its ending text over any step", () => {
  // Arrange
  const items = [step("Tickets", "stopped"), step("Spec", "working")];

  // Act
  const label = stepLabel(
    run(items, {
      lifecycle: "settled",
      end: { state: "settledManually" },
      attentionOwner: { index: 1, state: "needsInput" },
    }),
  );

  // Assert
  expect(label?.text).toBe("Settled manually");
});

it("an active Run with a recorded result still names its current step", () => {
  // Arrange
  const items = [step("Spec", "working")];

  // Act
  const label = stepLabel(run(items, { end: { state: "reached" }, endingName: "merged" }));

  // Assert
  expect(label?.text).toBe("Spec");
});
