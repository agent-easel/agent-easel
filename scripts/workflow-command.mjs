import { spawnSync } from "node:child_process";

export function runWorkflowCommand(command, options) {
  return spawnSync("bash", ["--norc", "-e", "-c", command], options);
}
