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

interface Span {
  readonly lo: number;
  readonly hi: number;
  readonly width: number;
  readonly cost: number;
}

interface Chip extends Span {
  readonly rest: number;
}

interface Plan {
  readonly dots: readonly number[];
  readonly guards: readonly number[];
  readonly chips: readonly (readonly Chip[])[];
  readonly rest: readonly number[];
}

function nextIndex(markers: readonly Marker[], matches: (item: Marker) => boolean) {
  const next = markers.map(() => markers.length).concat(markers.length);
  for (let index = markers.length - 1; index >= 0; index--)
    next[index] = matches(markers[index]!) ? index : next[index + 1]!;
  return next;
}

function chipsFrom(
  markers: readonly Marker[],
  from: number,
  breaks: { readonly ending: readonly number[]; readonly change: readonly number[] },
  weight: ReturnType<typeof countWeights>,
) {
  if (ending(markers[from]!)) return [];
  const last = breaks.ending[from]!;
  const change = breaks.change[from]!;
  const startsActive = active(markers[from]!);
  const cuts = [change, from + 9, from + 99, last].toSorted((a, b) => a - b);
  const chips: Span[] = [];
  let lo = from + 1;
  for (const cut of cuts) {
    if (lo > last) break;
    if (cut < lo) continue;
    const hi = Math.min(cut, last);
    const mixed = hi > change;
    const allActive = startsActive && !mixed;
    chips.push({
      lo,
      hi,
      width: chipWidth(lo - from, allActive ? lo - from : 0),
      cost:
        weight("chips") +
        (startsActive || mixed ? weight("activeChips") : 0) +
        (mixed ? weight("mixedChips") : 0),
    });
    lo = hi + 1;
  }
  return chips;
}

function narrowest(dots: readonly number[], spans: readonly (readonly Span[])[]) {
  const rest = dots.map(() => Infinity).concat(0);
  const levels = [rest.map(() => Infinity)];
  const lowest = ({ lo, hi }: Span) => {
    const level = Math.floor(Math.log2(hi - lo + 1));
    return Math.min(levels[level]![lo]!, levels[level]![hi - 2 ** level + 1]!);
  };
  const chips: Chip[][] = [];
  for (let index = dots.length; index >= 0; index--) {
    if (index < dots.length) {
      chips[index] = spans[index]!.map((span) => ({ ...span, rest: lowest(span) }));
      rest[index] = chips[index]!.reduce(
        (least, chip) => Math.min(least, MARKER_GAP + chip.width + chip.rest),
        MARKER_GAP + dots[index]! + rest[index + 1]!,
      );
    }
    levels[0]![index] = rest[index]!;
    for (let level = 1; index + 2 ** level <= rest.length; level++) {
      levels[level] ??= rest.map(() => Infinity);
      levels[level]![index] = Math.min(
        levels[level - 1]![index]!,
        levels[level - 1]![index + 2 ** (level - 1)]!,
      );
    }
  }
  return { rest, chips };
}

function plan(markers: readonly Marker[]): Plan {
  const kind = protection(markers);
  const weight = countWeights(markers);
  const isActive = nextIndex(markers, active);
  const isPassive = nextIndex(markers, (item) => !active(item));
  const breaks = {
    ending: nextIndex(markers, ending),
    change: markers.map((item, index) => (active(item) ? isPassive : isActive)[index]!),
  };
  const dots = markers.map((item) => MARKER_WIDTH[item.marker]);
  return {
    dots,
    guards: markers.map((item) => {
      const guarded = kind(item);
      return guarded ? weight(guarded) : 0;
    }),
    ...narrowest(
      dots,
      markers.map((_, from) => chipsFrom(markers, from, breaks, weight)),
    ),
  };
}

interface State {
  readonly width: number;
  readonly cost: number;
  readonly later: number;
  readonly from: number;
  readonly fromWidth: number;
  readonly folded: boolean;
}

interface Offer extends State {
  readonly hi: number;
}

const better = (a: State, b: State | undefined) =>
  !b || a.cost < b.cost || (a.cost === b.cost && a.later < b.later);

function admit(open: (Offer[] | undefined)[], offer: Offer) {
  const offers = open[offer.width] ?? [];
  if (offers.some((other) => other.hi >= offer.hi && !better(offer, other))) return;
  const kept = offers.filter((other) => other.hi > offer.hi || better(other, offer));
  const at = kept.findIndex((other) => other.hi > offer.hi);
  kept.splice(at < 0 ? kept.length : at, 0, offer);
  open[offer.width] = kept;
}

function frontier(
  reached: readonly (State | undefined)[],
  open: readonly (Offer[] | undefined)[],
  index: number,
  room: number,
) {
  const front: State[] = [];
  for (let width = 0; width <= room; width++) {
    const offers = open[width];
    while (offers && offers.length > 0 && offers[0]!.hi < index) offers.shift();
    const offered = offers?.[0];
    const state = offered && better(offered, reached[width]) ? offered : reached[width];
    if (state && (front.length === 0 || state.cost < front.at(-1)!.cost)) front.push(state);
  }
  return front;
}

function offerChips(steps: Plan, state: State, index: number, bound: number, starting: Offer[][]) {
  for (const chip of steps.chips[index]!) {
    const width = state.width + MARKER_GAP + chip.width;
    if (width + chip.rest <= bound)
      starting[chip.lo]!.push({
        width,
        cost: state.cost + chip.cost,
        later: state.later,
        from: index,
        fromWidth: state.width,
        folded: true,
        hi: chip.hi,
      });
  }
}

function search(steps: Plan, bound: number) {
  const count = steps.dots.length;
  const starting: Offer[][] = steps.rest.map(() => []);
  const open: (Offer[] | undefined)[] = [];
  const placed: Map<number, State>[] = [];
  let reached: (State | undefined)[] = [
    { width: 0, cost: 0, later: 0, from: -1, fromWidth: 0, folded: false },
  ];
  for (let index = 0; ; index++) {
    for (const offer of starting[index]!) admit(open, offer);
    const front = frontier(reached, open, index, bound - steps.rest[index]!);
    placed.push(new Map(front.map((state) => [state.width, state])));
    if (index === count) return { placed, front };
    reached = [];
    for (const state of front) {
      const width = state.width + MARKER_GAP + steps.dots[index]!;
      reached[width] = {
        width,
        cost: state.cost - steps.guards[index]!,
        later: state.later - (count - index),
        from: index,
        fromWidth: state.width,
        folded: false,
      };
      offerChips(steps, state, index, bound, starting);
    }
  }
}

type Part = number | Fold;

function rebuild(
  markers: readonly Marker[],
  placed: readonly ReadonlyMap<number, State>[],
  last: State,
): Part[] {
  const parts: Part[] = [];
  let index = markers.length;
  for (let state: State | undefined = last; state && state.from >= 0;) {
    parts.unshift(state.folded ? fold(markers.slice(state.from, index)) : state.from);
    index = state.from;
    state = placed[index]!.get(state.fromWidth);
  }
  return parts;
}

interface Layout {
  readonly width: number;
  readonly parts: readonly Part[];
}

interface Folding {
  readonly markers: readonly Marker[];
  readonly steps: Plan;
  bound: number;
  layouts: readonly Layout[];
}

const BOUND_HEADROOM = 64;
const KEPT_SHAPES = 256;
const byIdentity = new WeakMap<readonly Marker[], Folding>();
const byShape = new Map<string, Folding>();

function folding(markers: readonly Marker[]) {
  const known = byIdentity.get(markers);
  if (known) return known;
  const shape = JSON.stringify(markers.map(({ key, marker, owned }) => [key, marker, owned]));
  const found = byShape.get(shape) ?? { markers, steps: plan(markers), bound: 0, layouts: [] };
  byShape.delete(shape);
  byShape.set(shape, found);
  if (byShape.size > KEPT_SHAPES) byShape.delete(byShape.keys().next().value!);
  byIdentity.set(markers, found);
  return found;
}

function widen(found: Folding, room: number) {
  found.bound = found.bound === 0 ? room : room + BOUND_HEADROOM;
  const { placed, front } = search(found.steps, found.bound);
  found.layouts = front.map((state) => ({
    width: state.width,
    parts: rebuild(found.markers, placed, state),
  }));
}

export function foldStepStrip(
  markers: readonly Marker[],
  capacity: number,
): readonly (Marker | Fold)[] {
  if (markers.length === 0 || totalWidth(markers) <= capacity) return markers;
  const found = folding(markers);
  const room = Math.max(Math.floor(capacity) + MARKER_GAP, found.steps.rest[0]!);
  if (room > found.bound) widen(found, room);
  return found.layouts
    .findLast((layout) => layout.width <= room)!
    .parts.map((part) => (typeof part === "number" ? markers[part]! : part));
}
