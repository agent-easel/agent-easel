import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunImage, RunOrigin } from "@agent-easel/contracts";
import { detailRun } from "./support/run-detail.ts";
import { inputView } from "../src/runs/input-view.ts";

const clock = (at: string) => at.slice(11, 16);

const IMAGE: RunImage = {
  imageId: "img-1",
  sha256: "a".repeat(64),
  name: "settings-mock.png",
  mimeType: "image/png",
  sizeBytes: 4321,
};

const ORIGIN: RunOrigin = {
  trigger: { id: "trigger", name: "Ready issues" },
  repository: "agent-easel/agent-easel",
  issueNumber: 799,
  issueNodeId: "I_kw",
  url: "https://github.com/agent-easel/agent-easel/issues/799",
  title: "Add a diagnostic log export",
};

const viewOf = (overrides: Parameters<typeof detailRun>[0] = {}) =>
  inputView(detailRun(overrides), { projectTitle: "agent-easel", time: clock });

const rowLabels = (rows: readonly { label: string }[]) => rows.map((row) => row.label);

const rowTexts = (rows: readonly { label: string; value: string; accent: boolean }[]) =>
  rows.map((row) => `${row.label} ${row.value} ${row.accent}`);

await test("a prompt with no images is shown as written", () => {
  // Act
  const view = viewOf();

  // Assert
  assert.equal(view.prompt, "Add a diagnostic log export to Settings.");
  assert.deepEqual(view.images, []);
});

await test("the prompt is what the worker was sent, image references included", () => {
  // Arrange
  const run = {
    input: "Look at [Image 1: settings-mock.png] before changing the row.",
    segments: [
      { type: "text" as const, text: "Look at " },
      { type: "image" as const, imageId: "img-1" },
    ],
    images: [IMAGE],
  };

  // Act
  const view = viewOf(run);

  // Assert
  assert.equal(view.prompt, "Look at [Image 1: settings-mock.png] before changing the row.");
  assert.deepEqual(view.images, [
    {
      label: "Image 1: settings-mock.png",
      name: "settings-mock.png",
      sha256: IMAGE.sha256,
      sizeBytes: 4321,
    },
  ]);
});

await test("the input rows name the Flow, Project and when it started", () => {
  // Act
  const rows = viewOf().rows;

  // Assert
  assert.deepEqual(rowTexts(rows), [
    "Flow Spec → Ship false",
    "Project agent-easel false",
    "Started 13:02 false",
  ]);
});

await test("a Trigger-started Run names the Trigger and its issue", () => {
  // Act
  const rows = viewOf({ origin: ORIGIN }).rows;

  // Assert
  assert.deepEqual(rowTexts(rows), [
    "Flow Spec → Ship false",
    "Project agent-easel false",
    "Started by Trigger · agent-easel#799 true",
    "Started 13:02 false",
  ]);
});

await test("a Run whose Project the phone does not know shows no Project row", () => {
  // Act
  const view = inputView(detailRun(), { projectTitle: null, time: clock });

  // Assert
  assert.deepEqual(rowLabels(view.rows), ["Flow", "Started"]);
});
