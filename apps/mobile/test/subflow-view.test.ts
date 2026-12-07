import assert from "node:assert/strict";
import { test } from "node:test";
import { atMinute } from "./support/run-detail.ts";
import { subflowVisitMeta, subflowVisitStatus } from "../src/runs/subflow-view.ts";
import { dayAndTime } from "../src/runs/time-labels.ts";

const INVOCATION_STATES = [
  "queued",
  "active",
  "stopping",
  "returned",
  "nothing-returned",
  "cancelled",
] as const;

await test("a running visit is Working and a returned one is Finished", () => {
  // Act
  const statuses = INVOCATION_STATES.map((state) => subflowVisitStatus(state));

  // Assert
  assert.deepEqual(statuses, ["waiting", "working", "working", "finished", "stopped", "stopped"]);
});

await test("the visit meta names the visit, when it arrived and when it ended", () => {
  // Act
  const meta = subflowVisitMeta(3, atMinute(40), atMinute(58));

  // Assert
  assert.equal(
    meta,
    `Visit 3 · arrived ${dayAndTime(atMinute(40))} · ended ${dayAndTime(atMinute(58))}`,
  );
});

await test("a visit still running says nothing about ending", () => {
  // Act
  const meta = subflowVisitMeta(1, atMinute(40), null);

  // Assert
  assert.equal(meta, `Visit 1 · arrived ${dayAndTime(atMinute(40))}`);
});
