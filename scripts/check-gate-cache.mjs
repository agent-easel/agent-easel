import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));

function plannedSteps(plan) {
  return Object.entries(plan).flatMap(([task, { steps }]) =>
    steps.flatMap((step) => (step.plan ? plannedSteps(step.plan) : [{ ...step, task }])),
  );
}

export function findReplayableCompilerTasks(plan) {
  const compilerSteps = plannedSteps(plan).filter((step) => basename(step.program) === "tsc");
  if (compilerSteps.length === 0) throw new Error("the plan of gate:check has no tsc step");
  return compilerSteps.filter((step) => step.cache?.status !== "disabled").map((step) => step.task);
}

function loadPushGatePlan() {
  const output = execFileSync(
    "node_modules/.bin/vp",
    ["run", "--dry-run", "--json", "gate:check"],
    { cwd: rootDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(output).plan;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const tasks = findReplayableCompilerTasks(loadPushGatePlan());
    if (tasks.length > 0) {
      console.error(
        `The push gate could replay a stale TypeScript result:\n${tasks.map((task) => `  ${task}`).join("\n")}\n` +
          "Turn the task cache off for these tasks. See docs/adr/0015-never-replay-a-typescript-result.md.",
      );
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(
      `Gate cache check failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
