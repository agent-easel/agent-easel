import { expect, it } from "vite-plus/test";
import { stepStrip } from "../src/step-strip.ts";
import type { StepLabelRun } from "../src/step-label.ts";
import { foldStepStrip, markerCapacity } from "../src/step-strip-overflow.ts";

type Marker = Parameters<typeof foldStepStrip>[0][number];

it("a 14-step Flow at 224 px folds quiet runs but keeps original current, attention and ending identities", () => {
  // Arrange
  const run: StepLabelRun = {
    lifecycle: "active",
    settledReason: null,
    result: null,
    steps: {
      items: (
        [
          "finished",
          "finished",
          "finished",
          "finished",
          "finished",
          "finished",
          "working",
          "needsInput",
          "problem",
          "notReached",
          "notReached",
          "notReached",
          "notReached",
          "notReached",
        ] as const
      ).map((state, index) => ({
        blockId: `step-${index}`,
        name: `Step ${index}`,
        state,
      })),
      attentionOwner: { index: 8, state: "problem" },
      end: { state: "open" },
    },
  };

  // Act
  const markers = stepStrip(run).markers;
  const folded = foldStepStrip(markers, 144);
  const narrower = foldStepStrip(markers, 100);
  const wider = [224, 280, 300].map((width) => foldStepStrip(markers, width).length);

  // Assert
  expect(folded).toEqual([
    { key: "fold:step-0", count: 6, active: false, tone: "default", width: 16 },
    { key: "step-6", marker: "working", owned: false },
    { key: "step-7", marker: "needsInput", owned: false },
    { key: "step-8", marker: "problem", owned: true },
    { key: "step-9", marker: "notReached", owned: false },
    { key: "step-10", marker: "notReached", owned: false },
    { key: "step-11", marker: "notReached", owned: false },
    { key: "step-12", marker: "notReached", owned: false },
    { key: "step-13", marker: "notReached", owned: false },
    { key: "end", marker: "endOpen", owned: false },
  ]);
  expect(narrower).toEqual([
    { key: "fold:step-0", count: 6, active: false, tone: "default", width: 16 },
    { key: "step-6", marker: "working", owned: false },
    { key: "step-7", marker: "needsInput", owned: false },
    { key: "step-8", marker: "problem", owned: true },
    { key: "fold:step-9", count: 5, active: false, tone: "default", width: 16 },
    { key: "end", marker: "endOpen", owned: false },
  ]);
  expect(wider).toEqual([15, 15, 15]);
});

it.each([
  ["working", "working"],
  ["waiting", "waiting"],
] as const)("a hidden %s step sets the active chip's %s tone", (marker, tone) => {
  // Arrange
  const markers = [
    { key: "current", marker: "working", owned: false } as const,
    ...Array.from({ length: 20 }, (_, index) => ({
      key: `hidden-${index}`,
      marker,
      owned: false,
    })),
    { key: "end", marker: "endReached", owned: false } as const,
  ];

  // Act
  const folded = foldStepStrip(markers, 100);

  // Assert
  expect(folded).toEqual([
    markers[0],
    { key: "active:hidden-0", count: 20, active: true, tone, width: 49 },
    markers.at(-1),
  ]);
});

it.each([
  ["needsInput", "attention"],
  ["problem", "error"],
] as const)(
  "too many %s steps to show keep the earliest that fit and fold the rest with the %s tone",
  (marker, tone) => {
    // Arrange
    const markers = [
      { key: "current", marker: "working", owned: false } as const,
      ...Array.from({ length: 20 }, (_, index) => ({
        key: `hidden-${index}`,
        marker,
        owned: false,
      })),
      { key: "end", marker: "endReached", owned: false } as const,
    ];

    // Act
    const folded = foldStepStrip(markers, 100);

    // Assert
    expect(folded).toEqual([
      markers[0],
      markers[1],
      { key: "active:hidden-1", count: 19, active: true, tone, width: 49 },
      markers.at(-1),
    ]);
  },
);

it("different pixel capacities show more dots without a fixed step cap or mutating the input", () => {
  // Arrange
  const markers = Array.from({ length: 40 }, (_, index) => ({
    key: `step-${index}`,
    marker: "finished" as const,
    owned: false,
  }));
  const before = structuredClone(markers);

  // Act
  const counts = [224, 280, 300, 600].map((capacity) => foldStepStrip(markers, capacity).length);

  // Assert
  expect(counts).toEqual([1, 1, 1, 40]);
  expect(markers).toEqual(before);
});

it("parallel active steps fold into a summary with the most urgent hidden state, beside the owner", () => {
  // Arrange
  const markers = [
    { key: "current", marker: "working", owned: false },
    ...Array.from({ length: 7 }, (_, index) => ({
      key: `parallel-${index}`,
      marker: "working" as const,
      owned: false,
    })),
    { key: "human", marker: "needsInput", owned: false },
    { key: "failure", marker: "problem", owned: true },
    { key: "end", marker: "endOpen", owned: false },
  ] as const;

  // Act
  const roomy = foldStepStrip(markers, 95);
  const tight = foldStepStrip(markers, 80);

  // Assert
  expect(roomy).toEqual([
    markers[0],
    { key: "active:parallel-0", count: 8, active: true, tone: "attention", width: 44 },
    markers[9],
    markers.at(-1),
  ]);
  expect(tight).toEqual([
    { key: "active:current", count: 9, active: true, tone: "attention", width: 44 },
    markers[9],
    markers.at(-1),
  ]);
});

it("the attention owner stays visible when it fits beside the current step and the folded waits", () => {
  // Arrange
  const markers = [
    { key: "current", marker: "working", owned: false } as const,
    ...Array.from({ length: 10 }, (_, index) => ({
      key: `wait-${index}`,
      marker: "waiting" as const,
      owned: false,
    })),
    { key: "human", marker: "needsInput", owned: true } as const,
    { key: "end", marker: "endOpen", owned: false } as const,
  ];

  // Act
  const folded = foldStepStrip(markers, 100);

  // Assert
  expect(folded).toEqual([
    markers[0],
    { key: "active:wait-0", count: 10, active: true, tone: "waiting", width: 49 },
    markers[11],
    markers.at(-1),
  ]);
});

it("stopped steps fold like other passive steps, leaving every attention marker visible", () => {
  // Arrange
  const markers = [
    ...Array.from({ length: 15 }, (_, index) => ({
      key: `stopped-${index}`,
      marker: "stopped" as const,
      owned: false,
    })),
    { key: "current", marker: "working", owned: false } as const,
    { key: "human", marker: "needsInput", owned: false } as const,
    { key: "failure", marker: "problem", owned: true } as const,
    { key: "end", marker: "endOpen", owned: false } as const,
  ];

  // Act
  const folded = foldStepStrip(markers, 180);

  // Assert
  expect(folded).toEqual([
    { key: "fold:stopped-0", count: 15, active: false, tone: "default", width: 21 },
    ...markers.slice(15),
  ]);
});

it("folding keeps each passive run where it is, so future steps never move before the current step", () => {
  // Arrange
  const markers = [
    ...Array.from({ length: 5 }, (_, index) => ({
      key: `done-${index}`,
      marker: "finished" as const,
      owned: false,
    })),
    { key: "current", marker: "working", owned: false } as const,
    ...Array.from({ length: 10 }, (_, index) => ({
      key: `wait-${index}`,
      marker: "waiting" as const,
      owned: false,
    })),
    ...Array.from({ length: 5 }, (_, index) => ({
      key: `future-${index}`,
      marker: "notReached" as const,
      owned: false,
    })),
    { key: "end", marker: "endOpen", owned: false } as const,
  ];

  // Act
  const folded = foldStepStrip(markers, 120);

  // Assert
  expect(folded).toEqual([
    { key: "fold:done-0", count: 5, active: false, tone: "default", width: 16 },
    markers[5],
    { key: "active:wait-0", count: 10, active: true, tone: "waiting", width: 49 },
    { key: "fold:future-0", count: 5, active: false, tone: "default", width: 16 },
    markers.at(-1),
  ]);
});

it("a strip too narrow for its active steps folds each gap into one chip in place", () => {
  // Arrange
  const markers = [
    ...Array.from({ length: 5 }, (_, index) => ({
      key: `done-${index}`,
      marker: "finished" as const,
      owned: false,
    })),
    { key: "current", marker: "working", owned: false } as const,
    ...Array.from({ length: 10 }, (_, index) => ({
      key: `wait-${index}`,
      marker: "waiting" as const,
      owned: false,
    })),
    ...Array.from({ length: 5 }, (_, index) => ({
      key: `future-${index}`,
      marker: "notReached" as const,
      owned: false,
    })),
    { key: "end", marker: "endOpen", owned: false } as const,
  ];

  // Act
  const folded = foldStepStrip(markers, 80);

  // Assert
  expect(folded).toEqual([
    { key: "fold:done-0", count: 5, active: false, tone: "default", width: 16 },
    markers[5],
    { key: "fold:wait-0", count: 15, active: false, tone: "waiting", width: 21 },
    markers.at(-1),
  ]);
});

it("a labelled strip keeps room for a visible truncated label before folding its markers", () => {
  // Act
  const capacities = [markerCapacity(256, true), markerCapacity(256, false)];

  // Assert
  expect(capacities).toEqual([226, 256]);
});

it("folding a Block named end does not replace the ending marker with the same display key", () => {
  // Arrange
  const markers = [
    { key: "end", marker: "finished", owned: false } as const,
    ...Array.from({ length: 20 }, (_, index) => ({
      key: `future-${index}`,
      marker: "notReached" as const,
      owned: false,
    })),
    { key: "end", marker: "endOpen", owned: false } as const,
  ];

  // Act
  const folded = foldStepStrip(markers, 144);

  // Assert
  expect(folded).toEqual([
    { key: "fold:end", count: 21, active: false, tone: "default", width: 21 },
    markers.at(-1),
  ]);
});

const ALTERNATING = ["finished", "waiting"] as const;

const step = (key: string, marker: Marker["marker"], owned = false): Marker => ({
  key,
  marker,
  owned,
});

it("every attention step stays visible when an in-place fold of the steps before it fits", () => {
  // Arrange
  const markers = [
    ...Array.from({ length: 10 }, (_, index) => step(`early-${index}`, ALTERNATING[index % 2]!)),
    step("human", "needsInput"),
    step("failure", "problem", true),
    step("current", "working"),
    step("end", "endOpen"),
  ];

  // Act
  const folded = foldStepStrip(markers, 80);

  // Assert
  expect(folded).toEqual([
    { key: "fold:early-0", count: 10, active: false, tone: "waiting", width: 21 },
    ...markers.slice(10),
  ]);
});

it("a lone finished step stays a dot rather than a wider chip that would push out the current step", () => {
  // Arrange
  const markers = [
    step("first", "finished"),
    step("current", "working"),
    step("second", "finished"),
    ...Array.from({ length: 10 }, (_, index) => step(`wait-${index}`, "waiting")),
    step("failure", "problem", true),
    step("end", "endOpen"),
  ];

  // Act
  const folded = foldStepStrip(markers, 75);

  // Assert
  expect(folded).toEqual([
    markers[0],
    markers[1],
    { key: "fold:second", count: 11, active: false, tone: "waiting", width: 21 },
    markers.at(-2),
    markers.at(-1),
  ]);
});

it("a lone waiting step stays a dot rather than a wider active chip that would push out an attention step", () => {
  // Arrange
  const markers = [
    step("early", "waiting"),
    step("current", "working"),
    ...Array.from({ length: 8 }, (_, index) => step(`parallel-${index}`, "working")),
    step("human", "needsInput"),
    step("review", "needsInput", true),
    step("end", "endOpen"),
  ];

  // Act
  const folded = foldStepStrip(markers, 135);

  // Assert
  expect(folded).toEqual([
    markers[0],
    markers[1],
    { key: "active:parallel-0", count: 8, active: true, tone: "working", width: 44 },
    ...markers.slice(-3),
  ]);
});

const DOT: Record<Marker["marker"], number> = {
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
const ACTIVE_MARKERS = new Set(["working", "waiting", "joinWaiting", "needsInput", "problem"]);
const ATTENTION_MARKERS = new Set(["needsInput", "problem"]);
const isEnding = (item: Marker) => item.marker.startsWith("end");

type Layout = readonly (Marker | readonly Marker[])[];

function legalLayouts(markers: readonly Marker[]): Layout[] {
  if (markers.length === 0) return [[]];
  const [first, ...rest] = markers;
  const shown = legalLayouts(rest).map((layout) => [first!, ...layout]);
  if (isEnding(first!)) return shown;
  const folded: Layout[] = [];
  for (let end = 1; end <= markers.length && !isEnding(markers[end - 1]!); end++)
    for (const layout of legalLayouts(markers.slice(end)))
      folded.push([markers.slice(0, end), ...layout]);
  return [...shown, ...folded];
}

const chipWidth = (span: readonly Marker[]) =>
  11 +
  String(span.length).length * 5 +
  (span.every((item) => ACTIVE_MARKERS.has(item.marker)) ? 28 : 0);

const layoutWidth = (layout: Layout) =>
  layout.reduce(
    (sum, part) => sum + ("marker" in part ? DOT[part.marker] : chipWidth(part)),
    (layout.length - 1) * 6,
  );

const shownOf = (layout: Layout) => layout.filter((part): part is Marker => "marker" in part);

function protectedOf(markers: readonly Marker[]) {
  const current =
    markers.find((item) => item.marker === "working") ??
    markers.find((item) => ACTIVE_MARKERS.has(item.marker));
  return markers.filter(
    (item) => isEnding(item) || item === current || ATTENTION_MARKERS.has(item.marker),
  );
}

const PATTERN_MARKERS = [
  "finished",
  "notReached",
  "stopped",
  "working",
  "waiting",
  "needsInput",
  "problem",
] as const;

function patterns(count: number) {
  let seed = 851;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  return Array.from({ length: count }, (_, pattern) => {
    const length = 3 + Math.floor(next() * 5);
    const steps = Array.from({ length }, (_, index) =>
      step(`p${pattern}-${index}`, PATTERN_MARKERS[Math.floor(next() * PATTERN_MARKERS.length)]!),
    );
    const attention = steps.filter((item) => ATTENTION_MARKERS.has(item.marker));
    const owner = attention[Math.floor(next() * attention.length)];
    return [
      ...steps.map((item) => (item === owner ? { ...item, owned: true } : item)),
      step(`p${pattern}-end`, "endOpen"),
    ];
  });
}

type Folded = ReturnType<typeof foldStepStrip>;

const foldedWidth = (folded: Folded) =>
  folded.reduce(
    (sum, part) => sum + ("marker" in part ? DOT[part.marker] : part.width),
    (folded.length - 1) * 6,
  );

const visibleOf = (folded: Folded) => folded.filter((part): part is Marker => "marker" in part);

const stepCount = (folded: Folded) =>
  folded.reduce((sum, part) => sum + ("marker" in part ? 1 : part.count), 0);

const keepsProtected = (markers: readonly Marker[], visible: readonly Marker[]) =>
  protectedOf(markers).every((item) => visible.includes(item));

const passiveOnly = (layout: Layout) =>
  layout.every(
    (part) => "marker" in part || part.every((item) => !ACTIVE_MARKERS.has(item.marker)),
  );

function chipFitsUnfolded(markers: readonly Marker[], folded: Folded, capacity: number) {
  return folded.some((part, index) => {
    if ("marker" in part) return false;
    const start = stepCount(folded.slice(0, index));
    const span = markers.slice(start, start + part.count);
    const widths = folded.flatMap((other, at) =>
      at === index
        ? span.map((item) => DOT[item.marker])
        : ["marker" in other ? DOT[other.marker] : other.width],
    );
    return widths.reduce((sum, value) => sum + value, (widths.length - 1) * 6) <= capacity;
  });
}

function violations(markers: readonly Marker[], layouts: readonly Layout[], capacity: number) {
  const folded = foldStepStrip(markers, capacity);
  const visible = visibleOf(folded);
  const fitting = layouts.filter((layout) => layoutWidth(layout) <= capacity);
  const protectedFits = fitting.filter((layout) => keepsProtected(markers, shownOf(layout)));
  const foldsActive = folded.some((part) => !("marker" in part) && part.tone !== "default");
  return [
    stepCount(folded) !== markers.length && "step count",
    visible.some(
      (item, index) => index > 0 && markers.indexOf(item) < markers.indexOf(visible[index - 1]!),
    ) && "order",
    fitting.length > 0 && foldedWidth(folded) > capacity && "overflow",
    protectedFits.length > 0 && !keepsProtected(markers, visible) && "drops a protected step",
    protectedFits.some(passiveOnly) &&
      foldsActive &&
      "folds an active step while passive folds fit",
    chipFitsUnfolded(markers, folded, capacity) && "a chip fits unfolded",
  ].filter((found): found is string => Boolean(found));
}

const patternName = (markers: readonly Marker[], capacity: number) =>
  `${markers.map((item) => item.marker + (item.owned ? "*" : "")).join(",")} @${capacity}`;

const shortPatterns = patterns(400).map((markers) => {
  const layouts = legalLayouts(markers);
  const widths = [...new Set(layouts.map(layoutWidth))];
  return widths.map((capacity) => ({ markers, layouts, capacity }));
});
const batchSize = 40;
const shortPatternBatches = Array.from(
  { length: Math.ceil(shortPatterns.length / batchSize) },
  (_, i) => {
    const start = i * batchSize;
    return { start, cases: shortPatterns.slice(start, start + batchSize).flat() };
  },
);

it("covers more than 2000 short pattern and width combinations across all batches", () => {
  // Arrange
  const counts = shortPatternBatches.map(({ cases }) => cases.length);

  // Act
  const total = counts.reduce((sum, count) => sum + count, 0);

  // Assert
  expect(total).toBeGreaterThan(2000);
});

it.each(shortPatternBatches)(
  "short patterns starting at $start preserve order and protected steps whenever possible and avoid unnecessary chips",
  (batch) => {
    // Arrange
    const { cases } = batch;

    // Act
    const failures = cases.flatMap(({ markers, layouts, capacity }) =>
      violations(markers, layouts, capacity).map(
        (found) => `${patternName(markers, capacity)}: ${found}`,
      ),
    );

    // Assert
    expect(failures).toEqual([]);
  },
);

it.each([120, 194, 226])(
  "a 60-step Flow at %i px keeps its current step, each attention step and the ending within the width",
  (capacity) => {
    // Arrange
    const pattern = ["finished", "waiting", "finished", "notReached", "stopped"] as const;
    const markers = [
      ...Array.from({ length: 56 }, (_, index) =>
        step(`s${index}`, pattern[index % pattern.length]!),
      ),
      step("current", "working"),
      step("human", "needsInput"),
      step("failure", "problem", true),
      step("end", "endOpen"),
    ];

    // Act
    const folded = foldStepStrip(markers, capacity);

    // Assert
    expect(foldedWidth(folded)).toBeLessThanOrEqual(capacity);
    expect(folded.slice(-4)).toEqual(markers.slice(-4));
  },
);

function seeded(seed: number) {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
}

const NEAR_LIMIT_FLOWS = {
  "mixed states": (next: () => number) =>
    PATTERN_MARKERS[Math.floor(next() * PATTERN_MARKERS.length)]!,
  "many attention steps": (next: () => number) =>
    (["needsInput", "problem", "finished", "waiting", "notReached"] as const)[
      Math.floor(next() * 5)
    ]!,
  "attention only": (next: () => number) => (next() < 0.5 ? "needsInput" : "problem"),
} satisfies Record<string, (next: () => number) => Marker["marker"]>;

function nearLimitFlow(pattern: keyof typeof NEAR_LIMIT_FLOWS, keys = "n") {
  const next = seeded(857);
  const steps = Array.from({ length: 500 }, (_, index) =>
    step(`${keys}${index}`, NEAR_LIMIT_FLOWS[pattern](next)),
  );
  const owner = steps.findIndex((item) => ATTENTION_MARKERS.has(item.marker));
  return [
    ...steps.map((item, index) => (index === owner ? { ...item, owned: true } : item)),
    step(`${keys}-end`, "endOpen"),
  ];
}

function stripFailures(markers: readonly Marker[], stripWidth: number) {
  const capacity = markerCapacity(stripWidth, true);
  const folded = foldStepStrip(markers, capacity);
  const visible = visibleOf(folded);
  const kept = [
    markers.find((item) => item.marker === "working") ??
      markers.find((item) => ACTIVE_MARKERS.has(item.marker)),
    markers.find((item) => item.owned),
    markers.at(-1),
  ];
  return [
    foldedWidth(folded) > capacity && "overflow",
    stepCount(folded) !== markers.length && "step count",
    visible.some(
      (item, index) => index > 0 && markers.indexOf(item) < markers.indexOf(visible[index - 1]!),
    ) && "order",
    kept.some((item) => !visible.includes(item!)) && "drops the current step, owner or ending",
  ]
    .filter((found): found is string => Boolean(found))
    .map((found) => `${stripWidth} px: ${found}`);
}

const shapeOf = (folded: Folded) =>
  folded.map((part) =>
    "marker" in part ? part.marker : `+${part.count}${part.active ? " active" : ""}`,
  );

it.each(
  (Object.keys(NEAR_LIMIT_FLOWS) as (keyof typeof NEAR_LIMIT_FLOWS)[]).flatMap((pattern) =>
    [224, 280, 300].map((width) => [pattern, width] as const),
  ),
)(
  "a 500-step Flow of %s at a %i px strip keeps its current step, owner and ending in order within the width",
  (pattern, width) => {
    // Arrange
    const markers = nearLimitFlow(pattern);

    // Act
    const failures = stripFailures(markers, width);

    // Assert
    expect(failures).toEqual([]);
  },
);

it("dragging a 500-step strip through every width keeps each guarantee and matches a fresh fold", () => {
  // Arrange
  const markers = nearLimitFlow("many attention steps");
  const widths = Array.from({ length: 257 }, (_, index) => 480 - index);
  const checked = [224, 280, 300, 480];

  // Act
  const failures = [...widths, ...widths.toReversed()].flatMap((width) =>
    stripFailures(markers, width),
  );
  const dragged = checked.map((width) =>
    shapeOf(foldStepStrip(markers, markerCapacity(width, true))),
  );
  const fresh = checked.map((width, index) =>
    shapeOf(
      foldStepStrip(
        nearLimitFlow("many attention steps", `fresh${index}-`),
        markerCapacity(width, true),
      ),
    ),
  );

  // Assert
  expect(failures).toEqual([]);
  expect(dragged).toEqual(fresh);
});

it("a live update with the same step shape folds the same way and shows that update's own steps", () => {
  // Arrange
  const markers = nearLimitFlow("mixed states");
  const update = structuredClone(markers);
  const first = foldStepStrip(markers, 194);

  // Act
  const updated = foldStepStrip(update, 194);

  // Assert
  expect(updated).toEqual(first);
  expect(visibleOf(updated).every((item) => update.includes(item))).toBe(true);
});
