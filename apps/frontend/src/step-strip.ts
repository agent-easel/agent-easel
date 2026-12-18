import type { RunStep, RunStepSummary } from "@agent-easel/contracts";

export type StepMarker = "finished" | "notReached" | "working" | "endOpen" | "endReached";

interface StepStrip {
  readonly markers: readonly { readonly key: string; readonly marker: StepMarker }[];
  readonly label: string | null;
}

const TRACER_MARKER: Record<RunStep["state"], StepMarker> = {
  finished: "finished",
  stopped: "finished",
  notReached: "notReached",
  working: "working",
  waiting: "working",
  needsInput: "working",
  problem: "working",
};

export function stepStrip(steps: RunStepSummary): StepStrip {
  const markers = steps.items.flatMap((item) =>
    item.state === "joinWaiting" ? [] : [{ key: item.blockId, marker: TRACER_MARKER[item.state] }],
  );
  return {
    markers: steps.end
      ? [
          ...markers,
          { key: "end", marker: steps.end.state === "reached" ? "endReached" : "endOpen" },
        ]
      : markers,
    label: steps.items.find((item) => item.state === "working")?.name ?? null,
  };
}
