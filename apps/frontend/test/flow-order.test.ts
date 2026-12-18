import { expect, it } from "vite-plus/test";
import type { FlowGraph } from "@agent-easel/contracts";
import { reachableBlocks } from "@agent-easel/flow-layout";

type Wire = readonly [source: string, target: string, ending?: string];

function graph(
  inputs: readonly string[],
  wires: readonly Wire[],
  blocks: readonly (readonly [id: string, kind?: "agent" | "condition" | "join"])[],
): FlowGraph {
  return {
    flowInput: { position: { x: 0, y: 0 }, targetBlockIds: inputs },
    blocks: blocks.map(([id, kind = "agent"]) => {
      const position = { x: 0, y: 0 };
      if (kind === "join") return { id, name: id, kind, position };
      if (kind === "condition")
        return { id, name: id, kind, position, rules: [], otherwise: { id: "otherwise" } };
      return {
        id,
        name: id,
        kind,
        agentId: "agent",
        position,
        hiddenExitIds: [],
        localExits: [],
        revisitInstruction: "",
        revisitContext: "keep",
      };
    }),
    connections: wires.map(([sourceBlockId, targetBlockId, targetEndingId], index) => ({
      sourceBlockId,
      exitId: `exit-${index}`,
      targetBlockId,
      ...(targetEndingId !== undefined && { targetEndingId }),
    })),
  };
}

const ids = (flow: FlowGraph) => reachableBlocks(flow).map((block) => block.id);

it("walks from the Flow input, ordering sibling branches by connection order", () => {
  // Arrange
  const flow = graph(
    ["plan"],
    [
      ["plan", "build"],
      ["plan", "docs"],
      ["build", "ship"],
      ["docs", "ship"],
    ],
    [["ship"], ["docs"], ["build"], ["plan"]],
  );

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["plan", "build", "docs", "ship"]);
});

it("orders the Flow input's parallel targets by their order on the input", () => {
  // Arrange
  const flow = graph(["security", "code"], [], [["code"], ["security"]]);

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["security", "code"]);
});

it("goes breadth-first, so every Flow input target comes before what follows the first one", () => {
  // Arrange
  const flow = graph(
    ["worker", "second"],
    [
      ["follow-up", "last"],
      ["worker", "follow-up"],
      ["last", "worker"],
    ],
    [["last"], ["follow-up"], ["second"], ["worker"]],
  );

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["worker", "second", "follow-up", "last"]);
});

it("walks through Condition and Join and includes them", () => {
  // Arrange
  const flow = graph(
    ["route"],
    [
      ["route", "code"],
      ["route", "security"],
      ["code", "join"],
      ["security", "join"],
      ["join", "merge"],
    ],
    [["merge"], ["join", "join"], ["security"], ["code"], ["route", "condition"]],
  );

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["route", "code", "security", "join", "merge"]);
});

it("lists a converging Block where it is first reached, before the longer path that also feeds it", () => {
  // Arrange
  const flow = graph(
    ["route"],
    [
      ["route", "join"],
      ["route", "review"],
      ["review", "join"],
    ],
    [["route", "condition"], ["join", "join"], ["review"]],
  );

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["route", "join", "review"]);
});

it("visits each Block of a loop or cycle once, in the order it is first reached", () => {
  // Arrange
  const flow = graph(
    ["code"],
    [
      ["code", "review"],
      ["review", "code"],
      ["review", "fix"],
      ["fix", "review"],
      ["review", "", "merged"],
    ],
    [["fix"], ["review"], ["code"]],
  );

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["code", "review", "fix"]);
});

it("excludes Blocks the Flow input cannot reach, even when they wire into reachable Blocks", () => {
  // Arrange
  const flow = graph(
    ["start"],
    [
      ["start", "end"],
      ["orphan", "end"],
      ["island", "orphan"],
    ],
    [["island"], ["orphan"], ["start"], ["end"]],
  );

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["start", "end"]);
});

it("skips wires and Flow input targets that name no Block", () => {
  // Arrange
  const flow = graph(
    ["start", "ghost"],
    [
      ["start", "finish", "done"],
      ["start", "missing"],
    ],
    [["start"]],
  );

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["start"]);
});

it("follows a wire to an ending into a Block whose id is the Finish id, as Run reports always have", () => {
  // Arrange
  const flow = graph(["start"], [["start", "finish", "done"]], [["start"], ["finish"]]);

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["start", "finish"]);
});
