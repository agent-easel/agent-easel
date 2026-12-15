import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { atMinute, attentionMatter, detailRun, result, runBlock } from "./support/run-detail.ts";
import { clockTime } from "../src/runs/time-labels.ts";
import { runDetailMeta, runDetailPresentation } from "../src/runs/detail-summary.ts";

test("a Run with a pending question is Needs input", () => {
  // Arrange
  const run = detailRun({ attention: [attentionMatter("human")] });

  // Act
  const { status } = runDetailPresentation(run);

  // Assert
  assert.equal(status, "needs-input");
});

test("a Problem outranks a pending question", () => {
  // Arrange
  const run = detailRun({
    attention: [attentionMatter("human"), attentionMatter("execution-failed")],
  });

  // Act
  const { status } = runDetailPresentation(run);

  // Assert
  assert.equal(status, "problem");
});

test("a settled Run is Finished only when its result carried an output", () => {
  // Arrange
  const settled = detailRun({
    lifecycle: "settled",
    gateOpen: false,
    result: result("Fix merged", "Merged."),
  });
  const incomplete = {
    ...settled,
    result: result("Fix merged", null, { outputMissing: true }),
  };
  const silent = detailRun({ lifecycle: "settled", gateOpen: false });

  // Act
  const statuses = [settled, incomplete, silent].map((run) => runDetailPresentation(run).status);

  // Assert
  assert.deepEqual(statuses, ["finished", "stopped", "stopped"]);
});

test("an Active Run is Working while any Block reports", () => {
  // Arrange
  const working = detailRun();
  const waiting = detailRun({ blocks: [runBlock("worker", "Entry worker", "waiting")] });

  // Act
  const statuses = [working, waiting].map((run) => runDetailPresentation(run).status);

  // Assert
  assert.deepEqual(statuses, ["working", "waiting"]);
});

test("settled question and Problem history do not affect the current detail badge", () => {
  // Arrange
  const cleared = { settledAt: atMinute(12), link: "https://t3.example/old" };
  const run = detailRun({
    attention: [
      attentionMatter("native-request", cleared),
      attentionMatter("execution-failed", cleared),
    ],
  });
  // Act
  const presentation = runDetailPresentation(run);

  // Assert
  assert.deepEqual(presentation, { status: "working", needsInputLink: null });
});

test("a pending question opens its own T3 thread while it still needs input", () => {
  // Arrange
  const link = "https://t3.example/pending";
  const run = detailRun({
    attention: [
      attentionMatter("native-request", {
        link: "https://t3.example/old",
        settledAt: atMinute(11),
      }),
      attentionMatter("native-request", { link }),
    ],
  });
  // Act
  const presentation = runDetailPresentation(run);

  // Assert
  assert.deepEqual(presentation, { status: "needs-input", needsInputLink: link });
});

test("T3 reviews use the linked worker from the whole Run, including unseen Subflow visits", () => {
  // Arrange
  const reviewLink = "https://t3.example/nested";
  const run = detailRun({
    statusSummary: { needsInput: true, problem: false, working: true, reviewLink },
  });
  // Act
  const presentation = runDetailPresentation(run);

  // Assert
  assert.deepEqual(presentation, {
    status: "needs-input",
    needsInputLink: reviewLink,
  });
});

test("older cached detail can recognize a linked worker that awaits review in T3", () => {
  // Arrange
  const link = "https://t3.example/worker";
  const run = detailRun({
    blocks: [{ ...runBlock("worker", "Entry worker", "working"), link, progressOverdue: true }],
  });
  // Act
  const presentation = runDetailPresentation(run);

  // Assert
  assert.deepEqual(presentation, { status: "needs-input", needsInputLink: link });
});

test("confirmed settlement suppresses Needs input while workspace failure remains a Problem", () => {
  // Arrange
  const run = detailRun({
    gateOpen: false,
    attention: [attentionMatter("native-request", { link: "https://t3.example/worker" })],
    settlement: {
      state: "stopping",
      attempt: 1,
      attemptedAt: atMinute(12),
      requestedAt: atMinute(12),
      workers: [],
    },
  });
  const failed = {
    ...run,
    workspace: {
      mode: "worktree",
      state: "failed",
      baseRef: "main",
      branch: null,
      path: null,
      problem: "Workspace could not be created",
    },
  } as const;

  // Act
  const stopping = runDetailPresentation(run);
  const workspaceFailed = runDetailPresentation(failed);

  // Assert
  assert.deepEqual(stopping, { status: "working", needsInputLink: null });
  assert.deepEqual(workspaceFailed, { status: "problem", needsInputLink: null });
});

test("the header meta names the Flow, the Project and the moment it turned", () => {
  // Arrange
  const started = detailRun();
  const settled = detailRun({
    lifecycle: "settled",
    gateOpen: false,
    result: result("Fix merged", "Merged.", { acceptedAt: "2026-12-06T14:20:00.000Z" }),
  });

  // Act
  const meta = [runDetailMeta(started, "agent-easel"), runDetailMeta(settled, null)];

  // Assert
  assert.deepEqual(meta, [
    `Spec → Ship · agent-easel · started ${clockTime(atMinute(2))}`,
    `Spec → Ship · settled ${clockTime("2026-12-06T14:20:00.000Z")}`,
  ]);
});
