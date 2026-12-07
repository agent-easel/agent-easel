import assert from "node:assert/strict";
import { test } from "node:test";
import {
  atMinute,
  detailRun,
  draft,
  graph,
  pullRequest,
  repository,
  result,
  runBlock,
} from "./support/run-detail.ts";
import { resultView } from "../src/runs/result-view.ts";

const settled = (overrides: Parameters<typeof detailRun>[0] = {}) =>
  detailRun({
    lifecycle: "settled",
    gateOpen: false,
    result: result("Fix merged", "Merged as https://github.com/agent-easel/agent-easel/pull/800."),
    ...overrides,
  });

const artefactTexts = (run: ReturnType<typeof detailRun>) =>
  resultView(run).artefacts.map((row) => `${row.label} ${row.value}`);

await test("a Run that reached an Ending shows its result and who reported it", () => {
  // Arrange
  const run = settled({
    blocks: [{ ...runBlock("worker", "Implementer", "finished"), link: "t3://thread/1" }],
    repositories: [repository("worker", "Implementer", "fix/clipboard", [pullRequest(800)])],
  });

  // Act
  const view = resultView(run);

  // Assert
  assert.deepEqual(
    [view.state, view.title, view.body, view.copyText, view.at, view.openUrl, view.flag],
    [
      "reached",
      "Fix merged",
      "Merged as https://github.com/agent-easel/agent-easel/pull/800.",
      view.body,
      atMinute(55),
      "t3://thread/1",
      null,
    ],
  );
  assert.deepEqual(view.artefacts, [
    {
      label: "Pull request",
      value: "#800 · merged",
      url: "https://github.com/agent-easel/agent-easel/pull/800",
    },
    { label: "Branch", value: "fix/clipboard", url: null },
    { label: "Ending", value: "Fix merged", url: null },
  ]);
});

await test("a worker link of the Block that reported the result opens in T3 Code", () => {
  // Arrange
  const run = settled({ blocks: [runBlock("worker", "Implementer", "finished")] });

  // Act
  const view = resultView(run);

  // Assert
  assert.equal(view.openUrl, null);
});

await test("an Ending that required an output says which Block sent none", () => {
  // Arrange
  const run = settled({ result: result("Fix merged", null, { outputMissing: true }) });

  // Act
  const view = resultView(run);

  // Assert
  assert.deepEqual(
    [view.state, view.title, view.flag, view.body, view.copyText],
    [
      "reached",
      "Fix merged",
      "Output missing",
      "Ending Fix merged requires the branch that merged; Entry worker sent no message.",
      null,
    ],
  );
});

await test("an Ending with no output shows just its name", () => {
  // Arrange
  const run = settled({ result: result("Stopped", null) });

  // Act
  const view = resultView(run);

  // Assert
  assert.deepEqual([view.body, view.copyText], [null, null]);
});

await test("an Active Run has no result yet", () => {
  // Act
  const view = resultView(detailRun());

  // Assert
  assert.deepEqual(
    [view.state, view.title, view.body],
    ["not-yet", "No result yet", "The Run ends when a branch reaches an ending."],
  );
});

await test("a Run that ended without an Ending says so", () => {
  // Arrange
  const run = settled({ result: null });

  // Act
  const view = resultView(run);

  // Assert
  assert.deepEqual(
    [view.state, view.title, view.body],
    ["not-reached", "No result", "The Run ended without reaching an ending."],
  );
});

await test("a Flow with no Endings has no Result to show", () => {
  // Arrange
  const run = settled({
    result: null,
    definitions: {
      flow: draft("flow", "Spec → Ship", graph([], [], [])),
      agents: [],
    },
  });

  // Act
  const view = resultView(run);

  // Assert
  assert.deepEqual([view.state, view.title], ["none", "No endings"]);
});

await test("one row per branch and pull request the workers reported", () => {
  // Arrange
  const run = settled({
    repositories: [
      repository("worker", "Implementer", "fix/clipboard", [pullRequest(800)]),
      repository("reviewer", "Reviewer", "fix/clipboard", [pullRequest(801, "open")]),
    ],
  });

  // Act
  const artefacts = artefactTexts(run);

  // Assert
  assert.deepEqual(artefacts, [
    "Pull request #800 · merged",
    "Pull request #801 · open",
    "Branch fix/clipboard",
    "Ending Fix merged",
  ]);
});

await test("a Pull request whose state is unknown shows only its number", () => {
  // Arrange
  const run = settled({
    repositories: [repository("worker", "Implementer", null, [pullRequest(802, null)])],
  });

  // Act
  const artefacts = artefactTexts(run);

  // Assert
  assert.deepEqual(artefacts, ["Pull request #802", "Ending Fix merged"]);
});
