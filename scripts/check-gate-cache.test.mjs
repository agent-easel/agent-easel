import assert from "node:assert/strict";
import test from "node:test";
import { findReplayableCompilerTasks } from "./check-gate-cache.mjs";

const step = (program, status) => ({ program, cache: { status } });

void test("names every nested compiler task whose result could be replayed", () => {
  // Arrange
  const plan = {
    "gate:check": {
      steps: [
        {
          plan: {
            typecheck: { steps: [step("/repo/node_modules/.bin/tsc", "hit")] },
            build: { steps: [step("/repo/node_modules/.bin/tsc", "unknown")] },
            "typecheck:root": { steps: [step("/repo/node_modules/.bin/tsc", "disabled")] },
            test: { steps: [step("/usr/local/bin/node", "hit")] },
          },
        },
      ],
    },
  };

  // Act
  const tasks = findReplayableCompilerTasks(plan);

  // Assert
  assert.deepEqual(tasks, ["typecheck", "build"]);
});

void test("treats a compiler step without a cache status as replayable", () => {
  // Arrange
  const plan = { typecheck: { steps: [{ program: "/repo/node_modules/.bin/tsc" }] } };

  // Act
  const tasks = findReplayableCompilerTasks(plan);

  // Assert
  assert.deepEqual(tasks, ["typecheck"]);
});

void test("refuses a plan in which it finds no compiler step", () => {
  // Arrange
  const plan = { test: { steps: [step("/usr/local/bin/node", "hit")] } };

  // Act
  const check = () => findReplayableCompilerTasks(plan);

  // Assert
  assert.throws(check, /no tsc step/);
});
