import { expect, it } from "vite-plus/test";
import type {
  RunJoinMark,
  RunStep,
  RunStepAttentionOwner,
  RunStepSummary,
} from "@agent-easel/contracts";
import type { StepLabelRun } from "../src/step-label.ts";
import { stepStrip } from "../src/step-strip.ts";

const summary = (
  states: readonly (RunStep["state"] | "joinWaiting")[],
  end: RunStepSummary["end"] = null,
  attentionOwner?: RunStepAttentionOwner,
): StepLabelRun => ({
  lifecycle: "active",
  settledReason: null,
  result: null,
  steps: {
    items: states.map((state, index): RunStep | RunJoinMark =>
      state === "joinWaiting"
        ? { blockId: `block-${index}`, name: `Step ${index}`, state, arrived: 1, expected: 2 }
        : { blockId: `block-${index}`, name: `Step ${index}`, state },
    ),
    end,
    ...(attentionOwner === undefined ? {} : { attentionOwner }),
  },
});

it("the strip has one marker per step in order, then the ending marker", () => {
  // Arrange
  const run = summary(["finished", "working", "notReached"], { state: "open" });

  // Act
  const strip = stepStrip(run);

  // Assert
  expect(strip.markers).toStrictEqual([
    { key: "block-0", marker: "finished", owned: false },
    { key: "block-1", marker: "working", owned: false },
    { key: "block-2", marker: "notReached", owned: false },
    { key: "end", marker: "endOpen", owned: false },
  ]);
});

it("every step state has its own marker, a Join mark included", () => {
  // Arrange
  const run = summary(["waiting", "stopped", "joinWaiting", "needsInput", "problem"]);

  // Act
  const markers = stepStrip(run).markers.map(({ marker }) => marker);

  // Assert
  expect(markers).toStrictEqual(["waiting", "stopped", "joinWaiting", "needsInput", "problem"]);
});

it("only the step that owns the attention is marked as owning it", () => {
  // Arrange
  const run = summary(
    ["needsInput", "joinWaiting", "needsInput"],
    { state: "open" },
    { index: 2, state: "needsInput" },
  );

  // Act
  const owned = stepStrip(run).markers.map(({ owned }) => owned);

  // Assert
  expect(owned).toStrictEqual([false, false, true, false]);
});

it("a Problem step owning a Needs input badge shows the owned Needs input marker", () => {
  // Arrange
  const run = summary(["finished", "problem"], null, { index: 1, state: "needsInput" });

  // Act
  const markers = stepStrip(run).markers;

  // Assert
  expect(markers).toStrictEqual([
    { key: "block-0", marker: "finished", owned: false },
    { key: "block-1", marker: "needsInput", owned: true },
  ]);
});

it("a Join mark in the items does not shift the owner away from its step", () => {
  // Arrange
  const run = summary(["finished", "joinWaiting", "problem"], null, {
    index: 2,
    state: "problem",
  });

  // Act
  const markers = stepStrip(run).markers;

  // Assert
  expect(markers.map(({ key, owned }) => [key, owned])).toStrictEqual([
    ["block-0", false],
    ["block-1", false],
    ["block-2", true],
  ]);
});

it("an owner index that names a Join mark or no item owns nothing", () => {
  // Arrange
  const runs = [1, 9].map((index) =>
    summary(["working", "joinWaiting"], null, { index, state: "needsInput" }),
  );

  // Act
  const owned = runs.map((run) => stepStrip(run).markers.map((marker) => marker.owned));

  // Assert
  expect(owned).toStrictEqual([
    [false, false],
    [false, false],
  ]);
});

it("an ending marker follows the ending state", () => {
  // Arrange
  const states = ["open", "reached", "settledManually", "noResult"] as const;

  // Act
  const markers = states.map(
    (state) => stepStrip(summary(["finished"], { state })).markers.at(-1)?.marker,
  );

  // Assert
  expect(markers).toStrictEqual(["endOpen", "endReached", "endSettledManually", "endOpen"]);
});

it("a Flow without endings has no ending marker", () => {
  // Arrange
  const run = summary(["finished"]);

  // Act
  const last = stepStrip(run).markers.at(-1);

  // Assert
  expect(last).toStrictEqual({ key: "block-0", marker: "finished", owned: false });
});

it("the strip carries the label", () => {
  // Arrange
  const run = summary(["finished", "working", "working"], { state: "open" });

  // Act
  const { label } = stepStrip(run);

  // Assert
  expect(label).toStrictEqual({ text: "Step 1 +1", tone: "default" });
});

it("a Run with no steps and no ending has no strip", () => {
  // Arrange
  const run = summary([]);

  // Act
  const strip = stepStrip(run);

  // Assert
  expect(strip).toStrictEqual({ markers: [], label: null });
});
