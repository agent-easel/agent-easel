import type { StepMarker } from "./step-marker.ts";

type Marker = {
  readonly key: string;
  readonly marker: StepMarker;
  readonly owned: boolean;
};

type Fold = {
  readonly key: string;
  readonly count: number;
  readonly active: boolean;
  readonly tone: "default" | "working" | "waiting" | "attention" | "error";
  readonly width: number;
};

const MARKER_WIDTH: Record<StepMarker, number> = {
  finished: 6,
  notReached: 4,
  working: 8,
  waiting: 6,
  needsInput: 9,
  problem: 9,
  stopped: 6,
  joinWaiting: 6,
  endOpen: 6,
  endReached: 8,
  endSettledManually: 6,
};

const quiet = (item: Marker) => item.marker === "finished" || item.marker === "notReached";
const width = (item: Marker | Fold) => ("marker" in item ? MARKER_WIDTH[item.marker] : item.width);
const totalWidth = (items: readonly (Marker | Fold)[]) =>
  items.reduce((sum, item) => sum + width(item), Math.max(0, items.length - 1) * 6);

const URGENCY = {
  default: 0,
  waiting: 1,
  working: 2,
  attention: 3,
  error: 4,
} as const;

function tone(marker: StepMarker): Fold["tone"] {
  if (marker === "problem") return "error";
  if (marker === "needsInput") return "attention";
  if (marker === "working") return "working";
  if (marker === "waiting" || marker === "joinWaiting") return "waiting";
  return "default";
}

function fold(items: readonly Marker[], active = false): Fold {
  const count = items.length;
  return {
    key: `${active ? "active" : "fold"}:${items[0]!.key}`,
    count,
    active,
    tone: active
      ? items.reduce<Fold["tone"]>(
          (highest, item) =>
            URGENCY[tone(item.marker)] > URGENCY[highest] ? tone(item.marker) : highest,
          "default",
        )
      : "default",
    width: 11 + String(count).length * 5 + (active ? 28 : 0),
  };
}

const ending = (item: Marker) => item.marker.startsWith("end");
const active = (item: Marker) => URGENCY[tone(item.marker)] > 0;

function summarizeHidden(markers: readonly Marker[], keep: ReadonlySet<Marker>) {
  const hidden = markers.filter((item) => !keep.has(item));
  const passiveItems = hidden.filter((item) => !active(item));
  const activeItems = hidden.filter(active);
  return markers.flatMap<Marker | Fold>((item) => {
    if (keep.has(item)) return [item];
    if (item === passiveItems[0]) return [fold(passiveItems)];
    if (item === activeItems[0]) return [fold(activeItems, true)];
    return [];
  });
}

export function foldStepStrip(
  markers: readonly Marker[],
  capacity: number,
): readonly (Marker | Fold)[] {
  if (totalWidth(markers) <= capacity) return markers;
  let shown: readonly (Marker | Fold)[] = markers;
  const runs: Marker[][] = [];
  let currentRun: Marker[] | undefined;
  for (const marker of markers) {
    if (!quiet(marker)) {
      currentRun = undefined;
      continue;
    }
    if (!currentRun) runs.push((currentRun = []));
    currentRun.push(marker);
  }
  const saving = (run: Marker[]) => totalWidth(run) - width(fold(run));
  runs.sort((a, b) => saving(b) - saving(a));
  for (const run of runs) {
    if (totalWidth(shown) <= capacity) break;
    if (saving(run) <= 0) continue;
    const members = new Set(run);
    shown = shown.flatMap((item) =>
      item === run[0] ? [fold(run)] : "marker" in item && members.has(item) ? [] : [item],
    );
  }
  if (totalWidth(shown) <= capacity) return shown;

  const keep = new Set(markers.filter((item) => !quiet(item)));
  shown = summarizeHidden(markers, keep);
  if (totalWidth(shown) <= capacity) return shown;

  const current = markers.find((item) => item.marker === "working") ?? markers.find(active);
  return summarizeHidden(
    markers,
    new Set(markers.filter((item) => item === current || ending(item))),
  );
}
