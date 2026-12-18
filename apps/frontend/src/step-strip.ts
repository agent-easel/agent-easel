import { stepLabel, type StepLabel, type StepLabelRun } from "./step-label.ts";
import { attentionOwnerId, endMarker, stepMarker, type StepMarker } from "./step-marker.ts";

interface StepStrip {
  readonly markers: readonly {
    readonly key: string;
    readonly marker: StepMarker;
    readonly owned: boolean;
  }[];
  readonly label: StepLabel | null;
}

export function stepStrip(run: StepLabelRun): StepStrip {
  const { items, end } = run.steps;
  const ownerId = attentionOwnerId(run.steps);
  const markers = items.map((item) => ({
    key: item.blockId,
    marker: stepMarker(item),
    owned: item.blockId === ownerId,
  }));
  return {
    markers: end
      ? [...markers, { key: "end", marker: endMarker(end.state), owned: false }]
      : markers,
    label: stepLabel(run),
  };
}
