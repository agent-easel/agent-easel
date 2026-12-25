import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function plannedSteps(plan) {
  return Object.entries(plan).flatMap(([task, { steps }]) =>
    steps.flatMap((step) => (step.plan ? plannedSteps(step.plan) : [{ task, ...step }])),
  );
}

function pushGateSteps() {
  const output = execFileSync(
    "node_modules/.bin/vp",
    ["run", "--dry-run", "--json", "gate:check"],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return plannedSteps(JSON.parse(output).plan);
}

void test("the push gate never replays a TypeScript result from the task cache", () => {
  // Arrange
  const compilerSteps = pushGateSteps().filter((step) => basename(step.program) === "tsc");

  // Act
  const replayable = compilerSteps.filter((step) => step.cache.status !== "disabled");

  // Assert
  assert.ok(compilerSteps.some((step) => step.task === "apps/backend#typecheck:src"));
  assert.ok(compilerSteps.some((step) => step.task === "apps/backend#build"));
  assert.deepEqual(
    replayable.map((step) => step.task),
    [],
  );
});
