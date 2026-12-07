import assert from "node:assert/strict";
import { test } from "node:test";
import { atMinute, attentionMatter, detailRun, result, runBlock } from "./support/run-detail.ts";
import { clockTime } from "../src/runs/time-labels.ts";
import { runDetailMeta, runDetailStatus } from "../src/runs/detail-summary.ts";

await test("a Run with a pending question is Needs input", () => {
  // Arrange
  const run = detailRun({ attention: [attentionMatter("human")] });

  // Act
  const status = runDetailStatus(run);

  // Assert
  assert.equal(status, "needs-input");
});

await test("a Problem outranks a pending question", () => {
  // Arrange
  const run = detailRun({
    attention: [attentionMatter("human"), attentionMatter("execution-failed")],
  });

  // Act
  const status = runDetailStatus(run);

  // Assert
  assert.equal(status, "problem");
});

await test("a settled Run is Finished only when its result carried an output", () => {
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
  const statuses = [settled, incomplete, silent].map((run) => runDetailStatus(run));

  // Assert
  assert.deepEqual(statuses, ["finished", "stopped", "stopped"]);
});

await test("an Active Run is Working while any Block reports", () => {
  // Arrange
  const working = detailRun();
  const waiting = detailRun({ blocks: [runBlock("worker", "Entry worker", "waiting")] });

  // Act
  const statuses = [working, waiting].map((run) => runDetailStatus(run));

  // Assert
  assert.deepEqual(statuses, ["working", "waiting"]);
});

await test("the header meta names the Flow, the Project and the moment it turned", () => {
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
