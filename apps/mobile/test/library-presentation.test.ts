import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AgentCapabilities,
  AgentDefinition,
  AgentExecutionSettings,
  FlowGraph,
  FlowBlock,
} from "@agent-easel/contracts";
import {
  agentDetailSections,
  agentListRow,
  flowDetailBlocks,
  flowListRow,
  flowStructureMeta,
  owningProjectLabel,
  runCountLabel,
} from "../src/library/presentation.ts";

const position = { x: 0, y: 0 };

const block = (id: string, kind: FlowBlock["kind"], extra: Partial<FlowBlock> = {}): FlowBlock => {
  if (kind === "agent")
    return {
      id,
      name: id,
      position,
      kind,
      agentId: null,
      hiddenExitIds: [],
      localExits: [],
      revisitInstruction: "",
      revisitContext: "keep",
      ...extra,
    } as FlowBlock;
  if (kind === "wait")
    return {
      id,
      name: id,
      position,
      kind,
      duration: { amount: 1, unit: "hours" },
      ...extra,
    } as FlowBlock;
  if (kind === "continuation")
    return { id, name: id, position, kind, prompt: "go", ...extra } as FlowBlock;
  if (kind === "condition")
    return {
      id,
      name: id,
      position,
      kind,
      rules: [],
      otherwise: { id: "otherwise" },
      ...extra,
    } as FlowBlock;
  if (kind === "subflow")
    return { id, name: id, position, kind, flowId: null, ...extra } as FlowBlock;
  return { id, name: id, position, kind, ...extra } as FlowBlock;
};

const graph = (
  blocks: readonly FlowBlock[],
  options: {
    targets?: readonly string[];
    connections?: FlowGraph["connections"];
  } = {},
): FlowGraph => ({
  blocks,
  connections: options.connections ?? [],
  flowInput: {
    position,
    targetBlockIds: options.targets ?? blocks.slice(0, 1).map((item) => item.id),
  },
});

await test("a Flow with only sequential blocks shows the block count", () => {
  // Arrange
  const flow = graph([block("a", "human"), block("b", "human"), block("c", "human")]);

  // Act
  const meta = flowStructureMeta(flow);

  // Assert
  assert.equal(meta, "3 blocks");
});

await test("a Flow with multiple starts reports branches", () => {
  // Arrange
  const flow = graph([block("a", "human"), block("b", "human"), block("c", "join")], {
    targets: ["a", "b"],
  });

  // Act
  const meta = flowStructureMeta(flow);

  // Assert
  assert.equal(meta, "3 blocks · branches · Join");
});

await test("a Flow with a cycle reports loop", () => {
  // Arrange
  const flow = graph(
    [block("a", "human"), block("b", "human"), block("c", "human"), block("d", "human")],
    {
      connections: [
        { sourceBlockId: "a", exitId: "output", targetBlockId: "b" },
        { sourceBlockId: "b", exitId: "output", targetBlockId: "c" },
        { sourceBlockId: "c", exitId: "output", targetBlockId: "a" },
      ],
    },
  );

  // Act
  const meta = flowStructureMeta(flow);

  // Assert
  assert.equal(meta, "4 blocks · loop");
});

await test("a Flow with a Subflow leads with Subflow then the block count", () => {
  // Arrange
  const flow = graph([block("nested", "subflow"), block("done", "human")]);

  // Act
  const meta = flowStructureMeta(flow);

  // Assert
  assert.equal(meta, "Subflow · 2 blocks");
});

await test("run counts use singular and plural labels", () => {
  // Arrange
  const counts = [0, 1, 12] as const;

  // Act
  const labels = counts.map(runCountLabel);

  // Assert
  assert.deepEqual(labels, ["0 runs", "1 run", "12 runs"]);
});

await test("a Flow list row carries name, structure meta and run count", () => {
  // Arrange
  const draft = {
    id: "flow-1",
    name: "Spec → Ship",
    projectId: null,
    revision: 1,
    graph: graph(
      [
        block("a", "human"),
        block("b", "human"),
        block("c", "human"),
        block("d", "human"),
        block("e", "human"),
        block("j", "join"),
      ],
      { targets: ["a", "b"] },
    ),
    workspace: { mode: "checkout" as const },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    readiness: { ready: true, issues: [] },
  };

  // Act
  const row = flowListRow(draft, 12);

  // Assert
  assert.deepEqual(row, {
    id: "flow-1",
    name: "Spec → Ship",
    meta: "6 blocks · branches · Join",
    runs: "12 runs",
  });
});

await test("Owning Project labels are Mine, Global or built-in", () => {
  // Arrange
  const projects = [
    { id: "proj-mine", title: "agent-easel" },
    { id: "proj-other", title: "other" },
  ] as const;

  // Act
  const labels = [
    owningProjectLabel(null, projects, "proj-mine"),
    owningProjectLabel("proj-mine", projects, "proj-mine"),
    owningProjectLabel("proj-other", projects, "proj-mine"),
    owningProjectLabel("missing", projects, "proj-mine"),
  ];

  // Assert
  assert.deepEqual(labels, ["Global", "Mine", "Mine", "built-in"]);
});

await test("an Agent list row shows provider, model and Owning Project", () => {
  // Arrange
  const execution: AgentExecutionSettings = {
    environmentId: "env-1",
    providerInstanceId: "codex-1",
    modelId: "gpt-5.1",
    modelOptions: [],
  };
  const agent = {
    id: "agent-1",
    name: "Product engineer",
    prompt: "Build it",
    revision: 1,
    exits: [],
    projectOverrides: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    projectId: "proj-mine",
    execution,
  } satisfies AgentDefinition;
  const capabilities = {
    state: "ready",
    explanation: "",
    checkedAt: null,
    environments: [{ environmentId: "env-1", label: "Local" }],
    providers: [
      {
        providerInstanceId: "codex-1",
        displayName: "Codex",
        driverKind: "codex",
        models: [{ id: "gpt-5.1", label: "GPT-5.1" }],
        reporting: { supported: true, explanation: "" },
      },
    ],
  } satisfies AgentCapabilities;

  // Act
  const row = agentListRow(
    agent,
    capabilities,
    [{ id: "proj-mine", title: "agent-easel" }],
    "proj-mine",
  );

  // Assert
  assert.deepEqual(row, {
    id: "agent-1",
    name: "Product engineer",
    meta: "Codex · GPT-5.1 · Mine",
  });
});

await test("an Agent without execution settings needs a model", () => {
  // Arrange
  const agent = {
    id: "agent-2",
    name: "Draft",
    prompt: "",
    revision: 1,
    exits: [],
    projectOverrides: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    projectId: null,
    execution: null,
  } satisfies AgentDefinition;

  // Act
  const row = agentListRow(agent, null, [], null);

  // Assert
  assert.deepEqual(row, {
    id: "agent-2",
    name: "Draft",
    meta: "Needs a model · Global",
  });
});

await test("Flow detail lists each Block's kind and name", () => {
  // Arrange
  const flow = graph([
    block("review", "human"),
    { ...block("worker", "agent"), name: "Engineer", agentId: "a1" } as FlowBlock,
    block("join", "join"),
  ]);

  // Act
  const rows = flowDetailBlocks(flow);

  // Assert
  assert.deepEqual(rows, [
    { id: "review", title: "Human · review" },
    { id: "worker", title: "Agent · Engineer" },
    { id: "join", title: "Join · join" },
  ]);
});

await test("Agent detail lists execution settings and exits", () => {
  // Arrange
  const agent = {
    id: "agent-1",
    name: "Reviewer",
    prompt: "Review",
    revision: 2,
    exits: [
      { id: "ok", name: "Approved", description: "", messageRequired: false },
      { id: "no", name: "Changes", description: "", messageRequired: true },
    ],
    projectOverrides: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    projectId: null,
    execution: {
      environmentId: "env-1",
      providerInstanceId: "codex-1",
      modelId: "gpt-5.1",
      modelOptions: [],
    },
  } satisfies AgentDefinition;
  const capabilities = {
    state: "ready",
    explanation: "",
    checkedAt: null,
    environments: [{ environmentId: "env-1", label: "Local" }],
    providers: [
      {
        providerInstanceId: "codex-1",
        displayName: "Codex",
        driverKind: "codex",
        models: [{ id: "gpt-5.1", label: "GPT-5.1" }],
        reporting: { supported: true, explanation: "" },
      },
    ],
  } satisfies AgentCapabilities;

  // Act
  const sections = agentDetailSections(agent, capabilities);

  // Assert
  assert.deepEqual(sections, {
    execution: [
      { label: "Environment", value: "Local" },
      { label: "Provider", value: "Codex" },
      { label: "Model", value: "GPT-5.1" },
    ],
    exits: [
      { id: "ok", title: "Approved" },
      { id: "no", title: "Changes" },
    ],
  });
});
