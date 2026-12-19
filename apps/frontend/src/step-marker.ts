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

export function shownSteps({ items, attentionOwner }: RunStepSummary): {
  readonly items: readonly (RunStep | RunJoinMark)[];
  readonly owner: RunStep | null;
} {
  const owning = attentionOwner && items[attentionOwner.index];
  if (!owning || owning.state === "joinWaiting") return { items, owner: null };
  const owner: RunStep = { ...owning, state: attentionOwner.state };
  return { items: items.map((item) => (item === owning ? owner : item)), owner };
}
