import type { RunJoinMark, RunStep, RunStepEnd, RunStepSummary } from "@agent-easel/contracts";

export type StepMarker =
  | "finished"
  | "notReached"
  | "working"
  | "waiting"
  | "needsInput"
  | "problem"
  | "stopped"
  | "joinWaiting"
  | "endOpen"
  | "endReached"
  | "endSettledManually";

export function stepMarker(item: RunStep | RunJoinMark): StepMarker {
  return item.state;
}

const END_MARKER: Record<RunStepEnd, StepMarker> = {
  open: "endOpen",
  reached: "endReached",
  settledManually: "endSettledManually",
  noResult: "endOpen",
};

export function endMarker(state: RunStepEnd): StepMarker {
  return END_MARKER[state];
}

export function attentionOwnerId(steps: RunStepSummary): string | null {
  const owner = steps.attentionOwner === undefined ? undefined : steps.items[steps.attentionOwner];
  return owner && (owner.state === "needsInput" || owner.state === "problem")
    ? owner.blockId
    : null;
}
