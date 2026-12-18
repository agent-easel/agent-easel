import { expect, it } from "vite-plus/test";
import type { RunStepSummary } from "@agent-easel/contracts";
import { stepStrip } from "../src/step-strip.ts";

const summary = (
  states: readonly RunStepSummary["items"][number]["state"][],
  end: RunStepSummary["end"] = null,
): RunStepSummary => ({
  items: states.map((state, index) => ({
    blockId: `block-${index}`,
    name: `Step ${index}`,
    state,
  })),
  end,
});

it("the strip has one marker per step in order, then the ending marker", () => {
  // Arrange
  const steps = summary(["finished", "working", "notReached"], { state: "open" });

  // Act
  const strip = stepStrip(steps);

  // Assert
  expect(strip.markers).toStrictEqual([
    { key: "block-0", marker: "finished" },
    { key: "block-1", marker: "working" },
    { key: "block-2", marker: "notReached" },
    { key: "end", marker: "endOpen" },
  ]);
});

it("a reached ending is the reached ending marker and a Flow without endings has none", () => {
  // Arrange
  const reached = summary(["finished"], { state: "reached" });
  const endless = summary(["finished"]);

  // Act
  const markers = [stepStrip(reached), stepStrip(endless)].map((strip) => strip.markers.at(-1));

  // Assert
  expect(markers).toStrictEqual([
    { key: "end", marker: "endReached" },
    { key: "block-0", marker: "finished" },
  ]);
});

it("the label names the first working step", () => {
  // Arrange
  const steps = summary(["finished", "working", "working"], { state: "open" });

  // Act
  const { label } = stepStrip(steps);

  // Assert
  expect(label).toBe("Step 1");
});

it("a strip with no working step has no label", () => {
  // Arrange
  const steps = summary(["finished", "notReached"], { state: "open" });

  // Act
  const { label } = stepStrip(steps);

  // Assert
  expect(label).toBeNull();
});

it("a Run with no steps and no ending has no strip", () => {
  // Arrange
  const steps = summary([]);

  // Act
  const strip = stepStrip(steps);

  // Assert
  expect(strip).toStrictEqual({ markers: [], label: null });
});
