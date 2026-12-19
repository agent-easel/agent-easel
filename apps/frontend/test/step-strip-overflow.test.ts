import { expect, it } from "vite-plus/test";
import { stepStrip } from "../src/step-strip.ts";
import type { StepLabelRun } from "../src/step-label.ts";
import { foldStepStrip, markerCapacity } from "../src/step-strip-overflow.ts";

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
  ["needsInput", "attention"],
  ["problem", "error"],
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
