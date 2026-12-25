import type { RunDetail } from "@agent-easel/contracts";

export type RunResultState = "reached" | "not-yet" | "not-reached" | "none";

export function runResultState(run: RunDetail): RunResultState {
  if (run.result) return "reached";
  if (!run.definitions.flow.graph.finish?.endings.length) return "none";
  return run.lifecycle === "active" && run.gateOpen ? "not-yet" : "not-reached";
}

export const NO_RESULT_TEXT = {
  "not-yet": { title: "No result yet", body: "The Run ends when a branch reaches an ending." },
  "not-reached": { title: "No result", body: "The Run ended without reaching an ending." },
} as const;
