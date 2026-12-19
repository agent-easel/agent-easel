import { expect, it } from "vite-plus/test";
import type { FlowGraph } from "@agent-easel/contracts";
import {
  AUTHORING_DIMENSIONS,
  arrangeFlow,
  buildElkGraph,
  canvasGraph,
  createFlowLayoutDimensions,
  reachableBlocks,
} from "@agent-easel/flow-layout";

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

it("stops at a wire to an ending, even when a Block's id is the Finish id", () => {
  // Arrange
  const flow = graph(
    ["start"],
    [
      ["start", "finish", "done"],
      ["finish", "after"],
    ],
    [["start"], ["finish"], ["after"]],
  );

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["start"]);
});

it("does not bring a reachable Block whose id is the Finish id forward through an ending wire", () => {
  // Arrange
  const flow = graph(
    ["start"],
    [
      ["start", "finish", "done"],
      ["start", "review"],
      ["review", "finish"],
    ],
    [["finish"], ["review"], ["start"]],
  );

  // Act
  const order = ids(flow);

  // Assert
  expect(order).toStrictEqual(["start", "review", "finish"]);
});

function layoutGraph(inputs: readonly string[], wires: readonly Wire[], blocks: readonly string[]) {
  const flow = graph(
    inputs,
    wires,
    blocks.map((id) => [id]),
  );
  return canvasGraph(
    {
      ...flow,
      blocks: flow.blocks.map((block) => ({
        ...block,
        localExits: flow.connections
          .filter((wire) => wire.sourceBlockId === block.id)
          .map((wire) => ({
            id: wire.exitId,
            name: wire.exitId,
            description: "",
            messageRequired: false,
          })),
      })),
    },
    [],
  );
}

it("auto-arrange orders Blocks as the Flow input reaches them, then the Blocks it cannot reach", () => {
  // Arrange
  const flow = layoutGraph(
    ["plan"],
    [
      ["plan", "code"],
      ["plan", "docs"],
      ["code", "test"],
      ["docs", "publish"],
      ["island", "test"],
    ],
    ["publish", "island", "test", "docs", "code", "plan"],
  );

  // Act
  const children = buildElkGraph(
    flow,
    createFlowLayoutDimensions(flow, AUTHORING_DIMENSIONS),
  ).children!.map((node) => node.id);

  // Assert
  expect(children).toStrictEqual([
    "flow-input",
    "block:plan",
    "block:code",
    "block:docs",
    "block:test",
    "block:publish",
    "block:island",
  ]);
});

it("auto-arrange keeps a converging wire pointing forward and draws only the loop wire back", async () => {
  // Arrange
  const flow = layoutGraph(
    ["route"],
    [
      ["route", "merge"],
      ["route", "review"],
      ["review", "merge"],
      ["merge", "route"],
    ],
    ["merge", "review", "route"],
  );

  // Act
  const { blocks } = await arrangeFlow(
    flow,
    createFlowLayoutDimensions(flow, AUTHORING_DIMENSIONS),
  );

  // Assert
  const x = (id: string) => blocks.get(id)!.x;
  expect(x("route")).toBeLessThan(x("review"));
  expect(x("review")).toBeLessThan(x("merge"));
});

it("auto-arrange places a Block the Flow input cannot reach before the reachable Block it feeds", async () => {
  // Arrange
  const flow = layoutGraph(
    ["start"],
    [
      ["start", "end"],
      ["island", "end"],
    ],
    ["end", "island", "start"],
  );

  // Act
  const { blocks } = await arrangeFlow(
    flow,
    createFlowLayoutDimensions(flow, AUTHORING_DIMENSIONS),
  );

  // Assert
  expect(blocks.get("island")!.x).toBeLessThan(blocks.get("end")!.x);
  expect(blocks.get("start")!.x).toBeLessThan(blocks.get("end")!.x);
});
