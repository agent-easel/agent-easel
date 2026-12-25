import { expect, it } from "@effect/vitest";
import {
  authoringMcpClient,
  clonesMcpClient,
  storedFlow,
  toolReply,
} from "./support/factory-mcp.ts";
import { parseDefinitionLink } from "@agent-easel/contracts";

async function deepSavedPlacement(
  client: Awaited<ReturnType<typeof authoringMcpClient>>["client"],
  {
    blocks = 1,
    character = "p",
    depth = 33,
  }: { blocks?: number; character?: string; depth?: number } = {},
) {
  let flow = toolReply(
    await client.callTool({
      name: "factory_create_flow",
      arguments: {
        name: "Deep leaf",
        graph: {
          flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
          blocks: Array.from({ length: blocks }, (_, index) => ({
            id: index === 0 ? "review" : `review-${index}`,
            name: index === 0 ? "Review" : `Review ${index}`,
            kind: "human",
            position: { x: 400, y: index * 200 },
          })),
          connections: [],
        },
      },
    }),
  );
  const leaf = await storedFlow(client, flow.id);
  const placementPath: string[] = [];
  const placementFlowIds: string[] = [];
  for (let index = depth - 1; index >= 0; index--) {
    const blockId = String(index).padEnd(200, character);
    placementPath.unshift(blockId);
    placementFlowIds.unshift(flow.id);
    flow = toolReply(
      await client.callTool({
        name: "factory_create_flow",
        arguments: {
          name: `Deep parent ${index}`,
          graph: {
            flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [blockId] },
            blocks: [
              {
                id: blockId,
                name: "Placement",
                kind: "subflow",
                flowId: flow.id,
                position: { x: 400, y: 0 },
              },
            ],
            connections: [],
          },
        },
      }),
    );
  }
  return { flow: await storedFlow(client, flow.id), leaf, placementPath, placementFlowIds };
}

it("deep multi-Block inspection retains root metadata, bounds bulk links and retrieves an omitted exact target", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);
  const { flow, leaf, placementPath, placementFlowIds } = await deepSavedPlacement(client, {
    blocks: 10,
    character: "界",
  });
  // Act
  const bulk = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: flow.id, placementPath },
    }),
  );
  // Assert
  expect(parseDefinitionLink(bulk.link.url)).toMatchObject({ kind: "flow", id: flow.id });
  expect(bulk.graph).toEqual(flow.graph);
  expect(bulk.blockInspection.blocks).toHaveLength(10);
  expect(bulk.blockInspection.linkCoverage).toMatchObject({
    budgetBytes: 512 * 1024,
    total: 10,
    truncated: true,
    selectedBlockId: null,
  });
  const linked = bulk.blockInspection.blocks.filter((block: { link?: unknown }) => block.link);
  expect(linked.length).toBeGreaterThan(0);
  expect(linked.length).toBeLessThan(10);
  expect(
    Buffer.byteLength(JSON.stringify(linked.map((block: { link: unknown }) => block.link))),
  ).toBeLessThanOrEqual(512 * 1024);
  expect(bulk.blockInspection.linkCoverage.returned).toBe(linked.length);
  const omitted = bulk.blockInspection.blocks.at(-1);
  expect(omitted.link).toBeUndefined();
  const selected = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: flow.id, placementPath, blockId: omitted.id },
    }),
  );
  expect(selected.link).toEqual(bulk.link);
  expect(selected.blockInspection.blocks).toHaveLength(1);
  expect(selected.blockInspection.linkCoverage).toMatchObject({
    total: 1,
    returned: 1,
    truncated: false,
    selectedBlockId: omitted.id,
  });
  const link = selected.blockInspection.blocks[0].link;
  expect(link.target).toMatchObject({
    id: flow.id,
    blockId: omitted.id,
    placementPath,
    placementFlowIds,
  });
  expect(parseDefinitionLink(link.url)).toEqual(link.target);
  const below = toolReply(
    await client.callTool({
      name: "factory_save_flow",
      arguments: {
        flowId: leaf.id,
        expectedRevision: leaf.revision,
        expectedProjectId: null,
        name: leaf.name,
        graph: { ...leaf.graph, blocks: leaf.graph.blocks.slice(0, linked.length) },
      },
    }),
  );
  const belowRead = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: flow.id, placementPath },
    }),
  );
  expect(belowRead.blockInspection.linkCoverage).toMatchObject({
    total: linked.length,
    returned: linked.length,
    omitted: 0,
    truncated: false,
  });
  await client.callTool({
    name: "factory_save_flow",
    arguments: {
      flowId: leaf.id,
      expectedRevision: below.revision,
      expectedProjectId: null,
      name: leaf.name,
      graph: { ...leaf.graph, blocks: leaf.graph.blocks.slice(0, linked.length + 1) },
    },
  });
  const aboveRead = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: flow.id, placementPath },
    }),
  );
  expect(aboveRead.blockInspection.linkCoverage).toMatchObject({
    total: linked.length + 1,
    returned: linked.length,
    omitted: 1,
    truncated: true,
  });
});

it("selected deep Block inspection retains an individual link larger than the aggregate bulk allowance", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);
  const { flow, placementPath, placementFlowIds } = await deepSavedPlacement(client, {
    depth: 220,
    character: "界",
  });
  // Act
  const bulk = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: flow.id, placementPath },
    }),
  );
  const selected = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: flow.id, placementPath, blockId: "review" },
    }),
  );
  // Assert
  expect(bulk.link).toBeDefined();
  expect(bulk.blockInspection.blocks).toHaveLength(1);
  expect(bulk.blockInspection.blocks[0].link).toBeUndefined();
  expect(bulk.blockInspection.linkCoverage).toMatchObject({
    total: 1,
    returned: 0,
    truncated: true,
  });
  expect(selected.blockInspection.linkCoverage).toMatchObject({
    budgetBytes: null,
    total: 1,
    returned: 1,
    omitted: 0,
    truncated: false,
  });
  expect(selected.blockInspection.linkCoverage.bytes).toBeGreaterThan(512 * 1024);
  const link = selected.blockInspection.blocks[0].link;
  expect(link.target).toMatchObject({
    id: flow.id,
    blockId: "review",
    placementPath,
    placementFlowIds,
  });
  expect(parseDefinitionLink(link.url)).toEqual(link.target);
});

it("ordinary maximum-size Global root inspection, compact reads and exact selection preserve existing enrichment", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);
  const ids = [
    "new",
    "flow-input",
    "line\u0000block",
    ...Array.from({ length: 497 }, (_, index) => `block-${index}`),
  ];
  const created = toolReply(
    await client.callTool({
      name: "factory_create_flow",
      arguments: {
        name: "Maximum root",
        graph: {
          flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
          blocks: ids.map((id, index) => ({
            id,
            name: `Step ${index}`,
            kind: "human",
            position: { x: 400, y: index * 20 },
          })),
          connections: [],
        },
      },
    }),
  );
  // Act
  const root = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: created.id, placementPath: [] },
    }),
  );
  const selected = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: created.id, blockId: "new" },
    }),
  );
  const missing = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: created.id, blockId: "Step 0" },
    }),
  );
  const control = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: created.id, blockId: "line\u0000block" },
    }),
  );
  const reserved = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: created.id, blockId: "flow-input" },
    }),
  );
  const normal = toolReply(
    await client.callTool({ name: "factory_get_flow", arguments: { flowId: created.id } }),
  );
  const compact = toolReply(
    await client.callTool({ name: "factory_list_flows", arguments: { compact: true } }),
  );
  const discovery = await client.listTools();
  // Assert
  expect(root.graph.blocks.map((block: { id: string }) => block.id)).toEqual(ids);
  expect(root.link).toEqual(created.link);
  expect(root.blockInspection.blocks).toHaveLength(500);
  expect(root.blockInspection.linkCoverage).toMatchObject({
    total: 500,
    returned: 500,
    omitted: 0,
    truncated: false,
  });
  expect(selected.graph).toEqual(root.graph);
  expect(selected.blockInspection.blocks).toHaveLength(1);
  expect(selected.blockInspection.blocks[0].link.target).toMatchObject({
    blockId: "new",
    placementPath: [],
    placementFlowIds: [],
    projectId: null,
  });
  expect(missing.link).toEqual(created.link);
  expect(parseDefinitionLink(control.blockInspection.blocks[0].link.url)).toMatchObject({
    blockId: "line\u0000block",
  });
  expect(parseDefinitionLink(reserved.blockInspection.blocks[0].link.url)).toMatchObject({
    blockId: "flow-input",
  });
  expect(missing.blockInspection.blocks).toEqual([]);
  expect(missing.blockInspection.linkCoverage).toMatchObject({
    total: 0,
    returned: 0,
    selectedBlockId: "Step 0",
  });
  expect(normal.graph).toEqual(root.graph);
  expect(normal.blockInspection).toBeUndefined();
  expect(compact.find((flow: { id: string }) => flow.id === created.id).link).toEqual(created.link);
  const tool = discovery.tools.find((tool) => tool.name === "factory_get_flow")!;
  expect(tool.description).toContain("linkCoverage");
  expect(tool.description).toContain("blockId without placementPath selects a root Block");
  expect(tool.inputSchema.properties!.blockId).toMatchObject({
    type: "string",
    minLength: 1,
    maxLength: 2048,
  });
});

it("MCP emits a complete link through 33 saved placements with 200-character Block IDs", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);
  const { flow, placementPath, placementFlowIds } = await deepSavedPlacement(client);
  // Act
  const inspected = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: flow.id, placementPath },
    }),
  );
  // Assert
  const link = inspected.blockInspection.blocks[0].link;
  expect(link).toBeDefined();
  expect(link.url.length).toBeGreaterThan(8192);
  expect(parseDefinitionLink(link.url)).toEqual(link.target);
  expect(link.target.placementPath).toEqual(placementPath);
  expect(link.target.placementFlowIds).toEqual(placementFlowIds);
});

it("saved control-bearing Block names retain inspection links with readable fallback labels", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);
  const names = [
    "Review\nchanges",
    "Review\r\nchanges",
    "Review\tchanges",
    "\u0000",
    "Review 👩‍👩‍👧‍👦",
    "Review\ud800changes",
    "Review\u2028changes",
    "",
  ];
  const created = toolReply(
    await client.callTool({
      name: "factory_create_flow",
      arguments: {
        name: "Readable saved labels",
        graph: {
          flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
          blocks: names.map((name, index) => ({
            id: `block-${index}`,
            name,
            kind: "human",
            position: { x: 400, y: index * 200 },
          })),
          connections: [],
        },
      },
    }),
  );
  // Act
  const inspected = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: created.id, placementPath: [] },
    }),
  );
  // Assert
  expect(inspected.graph.blocks.map((block: { name: string }) => block.name)).toEqual([
    ...names.slice(0, 5),
    "Review\uFFFDchanges",
    "Review\u2028changes",
    "",
  ]);
  expect(inspected.blockInspection.blocks.map((block: { link?: unknown }) => !!block.link)).toEqual(
    [true, true, true, true, true, true, true, true],
  );
  expect(
    inspected.blockInspection.blocks.map(
      (block: { link: { target: { blockName: string } } }) => block.link.target.blockName,
    ),
  ).toEqual([
    "Review changes",
    "Review changes",
    "Review changes",
    "block-3",
    "Review 👩‍👩‍👧‍👦",
    "Review\uFFFDchanges",
    "Review changes",
    "block-7",
  ]);
  const link = inspected.blockInspection.blocks[0].link;
  expect(
    inspected.blockInspection.blocks.map((block: { link: { url: string } }) =>
      parseDefinitionLink(block.link.url),
    ),
  ).toEqual(
    inspected.blockInspection.blocks.map(
      (block: { link: { target: unknown } }) => block.link.target,
    ),
  );
  expect(parseDefinitionLink(link.url)).toEqual(link.target);
  expect(link.target.blockId).toBe("block-0");
  expect(link.label).toBe("Review changes · Block · Readable saved labels · Flow · Global");
});

it("Flow inspection returns Block links scoped to the exact repeated Subflow placement", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBe(false);
    return toolReply(result);
  };
  const child = await call("factory_create_flow", {
    name: "Shared review",
    graph: {
      blocks: [
        { id: "review", kind: "wait", name: "Review", duration: null, position: { x: 9000, y: 0 } },
      ],
      connections: [],
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
    },
  });
  const created = await call("factory_create_flow", {
    name: "Parent review",
    graph: {
      blocks: ["first", "second"].map((id) => ({
        id,
        kind: "subflow",
        name: id,
        flowId: child.id,
        position: { x: 0, y: 0 },
      })),
      connections: [],
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
    },
  });
  const root = await storedFlow(client, created.id);
  // Act
  const read = await call("factory_get_flow", { flowId: root.id, placementPath: ["second"] });
  // Assert
  expect(read.id).toBe(root.id);
  expect(read.blockInspection.blocks[0].link).toMatchObject({
    label: "Review · Block · Parent review / second · Flow · Global",
    target: {
      kind: "flow-block",
      id: root.id,
      blockId: "review",
      placementPath: ["second"],
      placementFlowIds: [child.id],
      blockName: "Review",
      projectId: null,
    },
    url: expect.stringMatching(/^https:\/\/agenteasel\.app\/open#v1\/flow-block\//),
  });
  const first = await call("factory_get_flow", { flowId: root.id, placementPath: ["first"] });
  expect(first.blockInspection.blocks[0].link.url).not.toBe(
    read.blockInspection.blocks[0].link.url,
  );
  const normal = await call("factory_get_flow", { flowId: root.id });
  expect(normal.graph).toEqual(root.graph);
  expect(normal.blockInspection).toBeUndefined();
  const inspectedRoot = await call("factory_get_flow", { flowId: root.id, placementPath: [] });
  expect(inspectedRoot.blockInspection.placementPath).toEqual([]);
  expect(inspectedRoot.blockInspection.blocks.map((block: { id: string }) => block.id)).toEqual([
    "first",
    "second",
  ]);
  const missing = await call("factory_get_flow", { flowId: root.id, placementPath: ["removed"] });
  expect(missing.graph).toEqual(root.graph);
  expect(missing.blockInspection).toBeUndefined();
  await call("factory_save_flow", {
    flowId: root.id,
    expectedRevision: root.revision,
    expectedProjectId: null,
    name: root.name,
    graph: {
      ...root.graph,
      blocks: [root.graph.blocks[0], { ...root.graph.blocks[1], flowId: null }],
    },
  });
  const inaccessible = await call("factory_get_flow", {
    flowId: root.id,
    placementPath: ["second"],
  });
  expect(inaccessible.blockInspection).toBeUndefined();
});

it("MCP returns a readable stable definition link when creating and reading a renamed Flow", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);
  const created = toolReply(
    await client.callTool({ name: "factory_create_flow", arguments: { name: "Review" } }),
  );
  // Act
  const saved = toolReply(
    await client.callTool({
      name: "factory_save_flow",
      arguments: {
        flowId: created.id,
        expectedRevision: created.revision,
        expectedProjectId: null,
        name: "Renamed review",
        graph: (await storedFlow(client, created.id)).graph,
      },
    }),
  );
  const read = toolReply(
    await client.callTool({ name: "factory_get_flow", arguments: { flowId: created.id } }),
  );
  // Assert
  expect(created.link).toMatchObject({
    label: "Review · Flow · Global",
    url: expect.stringMatching(/^https:\/\/agenteasel\.app\/open#v1\/flow\//),
  });
  expect(parseDefinitionLink(created.link.url)).toMatchObject({
    kind: "flow",
    id: created.id,
    projectId: null,
    serverId: expect.any(String),
  });
  expect(new URL(created.link.url).search).toBe("");
  expect(read.link).toEqual(saved.link);
  expect(read.link.url).toBe(created.link.url);
  expect(read.link.label).toBe("Renamed review · Flow · Global");
});

it("MCP links distinguish duplicate Project and Global Agents through compact reads, owner changes, copies and imports", async (c) => {
  // Arrange
  const { client, first } = await clonesMcpClient(c);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBe(false);
    return toolReply(result);
  };
  const input = {
    name: "Same name",
    prompt: "Never run this fixture.",
    execution: null,
    exits: [{ id: "done", name: "Done", description: "", messageRequired: false }],
  };
  // Act
  const global = await call("factory_create_agent", input);
  const project = await call("factory_create_agent", { ...input, projectId: first.id });
  const listed = await call("factory_list_agents", { compact: true });
  const moved = await call("factory_change_agent_owner", {
    agentId: global.id,
    expectedProjectId: null,
    projectId: first.id,
  });
  const duplicate = await call("factory_duplicate_agent", { agentId: project.id });
  const { document } = await call("factory_export_definition", { agentId: duplicate.id });
  const imported = await call("factory_import_definitions", {
    document: JSON.stringify(document),
    requestId: "linked-import",
    selections: Object.fromEntries(
      document.agents.map((agent: { key: string }) => [agent.key, null]),
    ),
    projectId: first.id,
  });
  // Assert
  expect(project.link.label).toContain(`Project ${first.title}`);
  expect(project.link.url).not.toBe(global.link.url);
  expect(listed.find((entry: { id: string }) => entry.id === project.id).link).toEqual(
    project.link,
  );
  expect(parseDefinitionLink(moved.link.url)).toMatchObject({ id: global.id, projectId: first.id });
  expect(parseDefinitionLink(duplicate.link.url)).toMatchObject({ id: duplicate.id });
  expect(duplicate.id).not.toBe(project.id);
  expect(imported.agents[0].link.label).toContain("Project");
  expect(parseDefinitionLink(imported.agents[0].link.url)).toMatchObject({
    kind: "agent",
    id: imported.agents[0].id,
    projectId: first.id,
  });
});
