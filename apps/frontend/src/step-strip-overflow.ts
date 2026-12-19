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
const passive = (item: Marker) => !active(item) && !ending(item);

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
    width: 11 + String(count).length * 5 + (allActive ? 28 : 0),
  };
}

function runsOf(items: readonly Marker[], same: (a: Marker, b: Marker) => boolean) {
  const runs: Marker[][] = [];
  for (const item of items) {
    const last = runs.at(-1);
    if (last && same(last.at(-1)!, item)) last.push(item);
    else runs.push([item]);
  }
  return runs;
}

function compose(markers: readonly Marker[], hidden: ReadonlySet<Marker>, split: boolean) {
  return runsOf(markers, (a, b) => hidden.has(a) === hidden.has(b)).flatMap<Marker | Fold>(
    (run) => {
      if (!hidden.has(run[0]!)) return run;
      return split ? runsOf(run, (a, b) => active(a) === active(b)).map(fold) : [fold(run)];
    },
  );
}

const LABEL_GAP = 6;
const TRUNCATED_LABEL_WIDTH = 24;

export function markerCapacity(stripWidth: number, labelled: boolean) {
  return labelled ? stripWidth - LABEL_GAP - TRUNCATED_LABEL_WIDTH : stripWidth;
}

export function foldStepStrip(
  markers: readonly Marker[],
  capacity: number,
): readonly (Marker | Fold)[] {
  const fits = (items: readonly (Marker | Fold)[]) => totalWidth(items) <= capacity;
  if (fits(markers)) return markers;
  const hidden = new Set<Marker>();
  const saving = (run: readonly Marker[]) => totalWidth(run) - width(fold(run));
  const passiveRuns = runsOf(markers, (a, b) => passive(a) && passive(b))
    .filter((run) => passive(run[0]!) && saving(run) > 0)
    .sort((a, b) => saving(b) - saving(a));
  let shown: readonly (Marker | Fold)[] = markers;
  for (const run of passiveRuns) {
    for (const item of run) hidden.add(item);
    shown = compose(markers, hidden, true);
    if (fits(shown)) return shown;
  }

  const owner = markers.find((item) => item.owned && active(item));
  const current = markers.find((item) => item.marker === "working") ?? markers.find(active);
  const keep = new Set(
    markers.filter((item) => ending(item) || item === current || item === owner),
  );
  const hideable = (item: Marker) => active(item) && !keep.has(item);
  const urgency = (run: readonly Marker[]) => URGENCY[tone(run[0]!.marker)];
  const activeRuns = runsOf(
    markers,
    (a, b) => hideable(a) && hideable(b) && tone(a.marker) === tone(b.marker),
  )
    .filter((run) => hideable(run[0]!))
    .reverse()
    .sort((a, b) => urgency(a) - urgency(b));
  for (const run of activeRuns) {
    for (const item of run) hidden.add(item);
    shown = compose(markers, hidden, true);
    if (fits(shown)) return shown;
  }

  const gaps = (kept: ReadonlySet<Marker>) =>
    compose(markers, new Set(markers.filter((item) => !kept.has(item))), false);
  shown = gaps(keep);
  if (fits(shown)) return shown;
  const last = owner ?? current;
  return gaps(new Set(markers.filter((item) => ending(item) || item === last)));
}
