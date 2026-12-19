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

const ending = (item: Marker) => item.marker.startsWith("end");
const active = (item: Marker) => URGENCY[tone(item.marker)] > 0;
const chipWidth = (count: number, activeCount: number) =>
  11 + String(count).length * 5 + (activeCount === count ? 28 : 0);

function fold(items: readonly Marker[]): Fold {
  const count = items.length;
  const allActive = items.every(active);
  return {
    key: `${allActive ? "active" : "fold"}:${items[0]!.key}`,
    count,
    active: allActive,
    tone: items.reduce<Fold["tone"]>(
      (highest, item) =>
        URGENCY[tone(item.marker)] > URGENCY[highest] ? tone(item.marker) : highest,
      "default",
    ),
    width: chipWidth(count, items.filter(active).length),
  };
}

const LABEL_GAP = 6;
const TRUNCATED_LABEL_WIDTH = 24;
const MARKER_GAP = 6;

export function markerCapacity(stripWidth: number, labelled: boolean) {
  return labelled ? stripWidth - LABEL_GAP - TRUNCATED_LABEL_WIDTH : stripWidth;
}

type Protection = "owner" | "current" | "problem" | "needsInput";

const RANKED_COUNTS = [
  "owner",
  "current",
  "problem",
  "needsInput",
  "activeChips",
  "mixedChips",
  "chips",
] as const;
type RankedCount = (typeof RANKED_COUNTS)[number];

interface Cost {
  readonly counts: number;
  readonly laterFirst: number;
}

const cheaper = (a: Cost, b: Cost | undefined) =>
  !b || a.counts < b.counts || (a.counts === b.counts && a.laterFirst < b.laterFirst);

interface Placement {
  readonly cost: Cost;
  readonly from: number;
  readonly fromWidth: number;
  readonly folded: boolean;
}

interface Span {
  readonly to: number;
  readonly width: number;
  readonly cost: Cost;
}

function protection(markers: readonly Marker[]) {
  const owner = markers.find((item) => item.owned && active(item));
  const current = markers.find((item) => item.marker === "working") ?? markers.find(active);
  return (item: Marker): Protection | null => {
    if (item === owner) return "owner";
    if (item === current) return "current";
    if (item.marker === "problem" || item.marker === "needsInput") return item.marker;
    return null;
  };
}

const SINGLE_STEPS = new Set<RankedCount>(["owner", "current"]);

function countWeights(markers: readonly Marker[]) {
  const weights = new Map<RankedCount, number>();
  RANKED_COUNTS.toReversed().reduce((weight, count) => {
    weights.set(count, weight);
    return weight * (SINGLE_STEPS.has(count) ? 2 : markers.length + 1);
  }, 1);
  return (count: RankedCount) => weights.get(count)!;
}

function spansFrom(
  markers: readonly Marker[],
  from: number,
  kind: ReturnType<typeof protection>,
  weight: ReturnType<typeof countWeights>,
) {
  const spans: Span[] = [];
  let protectedCounts = 0;
  let activeCount = 0;
  let laterFirst = 0;
  for (let to = from + 1; to <= markers.length && !ending(markers[to - 1]!); to++) {
    const item = markers[to - 1]!;
    const protectedAs = kind(item);
    if (protectedAs) protectedCounts += weight(protectedAs);
    if (active(item)) activeCount++;
    laterFirst += markers.length - to + 1;
    const count = to - from;
    const allActive = activeCount === count;
    const chipCounts =
      weight("chips") +
      (activeCount > 0 ? weight("activeChips") : 0) +
      (activeCount > 0 && !allActive ? weight("mixedChips") : 0);
    spans.push({
      to,
      width: chipWidth(count, activeCount),
      cost: { counts: protectedCounts + chipCounts, laterFirst },
    });
  }
  return spans;
}

function narrowestRest(markers: readonly Marker[]) {
  const rest = markers.map(() => Infinity).concat(0);
  for (let from = markers.length - 1; from >= 0; from--) {
    rest[from] = MARKER_GAP + MARKER_WIDTH[markers[from]!.marker] + rest[from + 1]!;
    let activeCount = 0;
    for (let to = from + 1; to <= markers.length && !ending(markers[to - 1]!); to++) {
      if (active(markers[to - 1]!)) activeCount++;
      rest[from] = Math.min(
        rest[from]!,
        MARKER_GAP + chipWidth(to - from, activeCount) + rest[to]!,
      );
    }
  }
  return rest;
}

function layoutsWithin(markers: readonly Marker[], bound: number) {
  const kind = protection(markers);
  const weight = countWeights(markers);
  const rest = narrowestRest(markers);
  const best = markers.map(() => new Map<number, Placement>());
  const done = new Map<number, Placement>();
  const offer = (index: number, width: number, placement: Placement) => {
    if (width + rest[index]! > bound) return;
    const target = index === markers.length ? done : best[index]!;
    if (cheaper(placement.cost, target.get(width)?.cost)) target.set(width, placement);
  };
  best[0]!.set(0, { cost: { counts: 0, laterFirst: 0 }, from: -1, fromWidth: 0, folded: false });
  for (let from = 0; from < markers.length; from++) {
    if (best[from]!.size === 0) continue;
    const spans = spansFrom(markers, from, kind, weight);
    for (const [width, { cost }] of best[from]!) {
      offer(from + 1, width + MARKER_GAP + MARKER_WIDTH[markers[from]!.marker], {
        cost,
        from,
        fromWidth: width,
        folded: false,
      });
      for (const span of spans)
        offer(span.to, width + MARKER_GAP + span.width, {
          cost: {
            counts: cost.counts + span.cost.counts,
            laterFirst: cost.laterFirst + span.cost.laterFirst,
          },
          from,
          fromWidth: width,
          folded: true,
        });
    }
  }
  return { best, done };
}

function rebuild(
  markers: readonly Marker[],
  best: readonly Map<number, Placement>[],
  last: Placement,
): (Marker | Fold)[] {
  const shown: (Marker | Fold)[] = [];
  let index = markers.length;
  for (let placement: Placement | undefined = last; placement && placement.from >= 0;) {
    const span = markers.slice(placement.from, index);
    shown.unshift(...(placement.folded ? [fold(span)] : span));
    index = placement.from;
    placement = best[index]!.get(placement.fromWidth);
  }
  return shown;
}

function pick(done: ReadonlyMap<number, Placement>) {
  let chosen: { width: number; placement: Placement } | undefined;
  for (const [width, placement] of done) {
    const { counts, laterFirst } = placement.cost;
    const wins =
      !chosen ||
      counts < chosen.placement.cost.counts ||
      (counts === chosen.placement.cost.counts &&
        (width < chosen.width ||
          (width === chosen.width && laterFirst < chosen.placement.cost.laterFirst)));
    if (wins) chosen = { width, placement };
  }
  return chosen?.placement;
}

export function foldStepStrip(
  markers: readonly Marker[],
  capacity: number,
): readonly (Marker | Fold)[] {
  if (markers.length === 0 || totalWidth(markers) <= capacity) return markers;
  const within = layoutsWithin(markers, Math.floor(capacity) + MARKER_GAP);
  const fitting = pick(within.done);
  if (fitting) return rebuild(markers, within.best, fitting);
  const narrowest = narrowestRest(markers)[0]!;
  const tightest = layoutsWithin(markers, narrowest);
  return rebuild(markers, tightest.best, pick(tightest.done)!);
}
