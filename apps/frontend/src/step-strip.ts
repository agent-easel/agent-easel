import type { RunStepState, RunStepSummary } from "@agent-easel/contracts";

export type StepMarker = RunStepState | "endOpen" | "endReached";

interface StepStrip {
  readonly markers: readonly { readonly key: string; readonly marker: StepMarker }[];
  readonly label: string | null;
}

export function stepStrip(steps: RunStepSummary): StepStrip {
  const markers = steps.items.map((step) => ({ key: step.blockId, marker: step.state }));
  return {
    markers: steps.end
      ? [
          ...markers,
          { key: "end", marker: steps.end.state === "reached" ? "endReached" : "endOpen" },
        ]
      : markers,
    label: steps.items.find((step) => step.state === "working")?.name ?? null,
  };
}
