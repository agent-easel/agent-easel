import { expect, it } from "@effect/vitest";
import {
  compactSubflowWorkerThreadTitle,
  compactTitleThreadTitle,
  compactWorkerThreadTitle,
  titleThreadLaunchTitle,
  workerThreadTitle,
} from "../src/runner/worker-title.ts";

const run = { number: 42, title: "Ship search" };

function agent(id: string, name: string) {
  return { id, name, kind: "agent" as const };
}

it("a numberless Run with one blank Agent label uses only its title", () => {
  // Arrange
  const blocks = [agent("worker", "\t\u0085 "), { id: "pause", name: "", kind: "wait" as const }];

  // Act
  const title = workerThreadTitle({ number: null, title: run.title }, blocks, "worker");

  // Assert
  expect(title).toBe("Ship search");
});

it("blank Agent labels receive ordinals in the captured Flow order", () => {
  // Arrange
  const blocks = [agent("first", ""), agent("second", "\u2003")];

  // Act
  const title = workerThreadTitle(run, blocks, "second");

  // Assert
  expect(title).toBe("EASEL-42 (2) · Ship search");
});

it("numberless Runs with named Agent Blocks preserve Markdown and collapse Unicode whitespace", () => {
  // Arrange
  const blocks = [agent("worker", "  Review\u2028\n\t**diff**  ")];

  // Act
  const title = workerThreadTitle(
    { number: null, title: ' repo#42:\u0085\u00a0  **Repair** "search" ' },
    blocks,
    "worker",
  );

  // Assert
  expect(title).toBe('Review **diff** · repo#42: **Repair** "search"');
});

it("Block label clipping leaves a combining sequence intact and only adds an ellipsis when shortened", () => {
  // Arrange
  const blocks = [agent("worker", "abcdefghijklmnopqrstu" + "e\u0301" + "XY")];

  // Act
  const title = workerThreadTitle(run, blocks, "worker");

  // Assert
  expect(title).toBe("EASEL-42 abcdefghijklmnopqrstue\u0301… · Ship search");
});

it("a Block label that fits exactly keeps its final non-BMP character without an ellipsis", () => {
  // Arrange
  const blocks = [agent("worker", "abcdefghijklmnopqrstuvw🐈")];

  // Act
  const title = workerThreadTitle(run, blocks, "worker");

  // Assert
  expect(title).toBe("EASEL-42 abcdefghijklmnopqrstuvw🐈 · Ship search");
});

it("the 200-code-point title cap leaves no fragment of a joined emoji", () => {
  // Arrange
  const title = "x".repeat(184) + "👩‍💻 tail";
  const blocks = [agent("worker", "A")];

  // Act
  const rendered = workerThreadTitle({ ...run, title }, blocks, "worker");

  // Assert
  expect(rendered).toBe(`EASEL-42 A · ${"x".repeat(184)}…`);
  expect(Array.from(rendered)).toHaveLength(198);
});

it("a Subflow worker keeps its identifying suffix inside the title clipping allowance", () => {
  // Arrange
  const blocks = [agent("worker", "Review")];

  // Act
  const title = workerThreadTitle(
    { ...run, title: "x".repeat(300) },
    blocks,
    "worker",
    " · block-id",
  );

  // Assert
  expect(title).toBe(`EASEL-42 Review · ${"x".repeat(170)}… · block-id`);
  expect(Array.from(title)).toHaveLength(200);
});

it("collision ordinals skip reserved literal suffixes even when spelled with leading zeros", () => {
  // Arrange
  const blocks = [
    agent("first", "Review"),
    agent("second", "Review"),
    agent("literal-one", "Review (1)"),
    agent("literal-two", "Review (02)"),
  ];

  // Act
  const title = workerThreadTitle(run, blocks, "first");

  // Assert
  expect(title).toBe("EASEL-42 Review (3) · Ship search");
});

it("ordinals remain unique when distinct clipped labels become equal after making room for the ordinal", () => {
  // Arrange
  const shared = "abcdefghijklmnopqrst";
  const blocks = [
    agent("first", `${shared}ABC extra`),
    agent("second", `${shared}DEF extra`),
    agent("third", `${shared}ABC more`),
    agent("fourth", `${shared}DEF more`),
  ];

  // Act
  const title = workerThreadTitle(run, blocks, "fourth");

  // Assert
  expect(title).toBe("EASEL-42 abcdefghijklmnopqrs… (4) · Ship search");
});

it("distinct labels with a literal separator keep their captured names", () => {
  // Arrange
  const blocks = [agent("short", "A"), agent("long", "A · B")];

  // Act
  const titles = blocks.map(({ id }) => workerThreadTitle({ ...run, title: "Ship" }, blocks, id));

  // Assert
  expect(titles).toStrictEqual(["EASEL-42 A · Ship", "EASEL-42 A · B · Ship"]);
});

it("500 Agents sharing ordinal-width prefixes keep distinct titles in captured order", () => {
  // Arrange
  const blocks = Array.from({ length: 500 }, (_, index) =>
    agent(String(index), "abcdefghijklmnopqrst" + String(index >> 1).padStart(3, "0") + " worker"),
  );

  // Act
  const titles = blocks.map(({ id }) => workerThreadTitle(run, blocks, id));

  // Assert
  expect(new Set(titles).size).toBe(500);
  expect(titles.at(-1)).toBe("EASEL-42 abcdefghijklmnopq… (500) · Ship search");
});

it("a compact title leads with the Block label and keeps the Run number", () => {
  // Arrange
  const blocks = [agent("worker", "  Bug\n Fixer ")];

  // Act
  const title = compactWorkerThreadTitle({ number: 195 }, blocks, "worker");

  // Assert
  expect(title).toBe("Bug Fixer · EASEL-195");
});

it("a compact title keeps the grapheme-safe label clip and collision ordinals", () => {
  // Arrange
  const blocks = [
    agent("long", "abcdefghijklmnopqrstu" + "e\u0301" + "XY"),
    agent("first", "Review"),
    agent("second", "Review"),
  ];

  // Act
  const titles = blocks.map(({ id }) => compactWorkerThreadTitle(run, blocks, id));

  // Assert
  expect(titles).toStrictEqual([
    "abcdefghijklmnopqrstue\u0301… · EASEL-42",
    "Review (1) · EASEL-42",
    "Review (2) · EASEL-42",
  ]);
});

it("a numberless compact title is the label alone", () => {
  // Arrange
  const blocks = [agent("worker", "Reviewer")];

  // Act
  const title = compactWorkerThreadTitle({ number: null }, blocks, "worker");

  // Assert
  expect(title).toBe("Reviewer");
});

it("a Subflow Worker compact title names the Block, the Run and the numbered Subflow Block", () => {
  // Arrange
  const blocks = [agent("reviewer", "Reviewer")];

  // Act
  const title = compactSubflowWorkerThreadTitle({ number: 195 }, blocks, "reviewer", {
    name: "Check",
    ordinal: 2,
  });

  // Assert
  expect(title).toBe("Reviewer · EASEL-195 · Check #2");
});

it("a numberless Run's Subflow Worker title drops the Run number", () => {
  // Arrange
  const blocks = [agent("reviewer", "Reviewer")];

  // Act
  const title = compactSubflowWorkerThreadTitle({ number: null }, blocks, "reviewer", {
    name: "Check",
    ordinal: 12,
  });

  // Assert
  expect(title).toBe("Reviewer · Check #12");
});

it("a Subflow Block label is one line and clipped to 24 characters without splitting a grapheme", () => {
  // Arrange
  const blocks = [agent("reviewer", "Reviewer")];
  const placement = { name: "  Deep\n review " + "e\u0301".repeat(30), ordinal: 3 };

  // Act
  const title = compactSubflowWorkerThreadTitle({ number: 7 }, blocks, "reviewer", placement);

  // Assert
  expect(title).toBe(`Reviewer · EASEL-7 · Deep review ${"e\u0301".repeat(5)}… #3`);
  expect(Array.from(title.split(" · ")[2]!.replace(/ #3$/u, ""))).toHaveLength(23);
});

it("Subflow Worker titles keep Block label collision ordinals within the Subflow's own Blocks", () => {
  // Arrange
  const blocks = [agent("first", "Review"), agent("second", "Review")];
  const placement = { name: "Check", ordinal: 1 };

  // Act
  const titles = blocks.map(({ id }) =>
    compactSubflowWorkerThreadTitle(run, blocks, id, placement),
  );

  // Assert
  expect(titles).toStrictEqual([
    "Review (1) · EASEL-42 · Check #1",
    "Review (2) · EASEL-42 · Check #1",
  ]);
});

it("a blank Subflow Block label leaves the marker alone", () => {
  // Arrange
  const blocks = [agent("reviewer", "Reviewer")];

  // Act
  const title = compactSubflowWorkerThreadTitle({ number: 7 }, blocks, "reviewer", {
    name: " \u2003",
    ordinal: 4,
  });

  // Assert
  expect(title).toBe("Reviewer · EASEL-7 · #4");
});

it.for([
  {
    number: 7,
    launch: "AgentEasel title · EASEL-7 · run-uuid",
    compact: "AgentEasel title · EASEL-7",
  },
  { number: null, launch: "AgentEasel title · run-uuid", compact: "AgentEasel title" },
])(
  "the title thread's launch and compact titles for a Run numbered $number",
  ({ number, launch, compact }) => {
    // Arrange
    const run = { id: "run-uuid", number };

    // Act
    const titles = [titleThreadLaunchTitle(run), compactTitleThreadTitle(run)];

    // Assert
    expect(titles).toStrictEqual([launch, compact]);
  },
);
