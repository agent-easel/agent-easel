import { expect, it } from "@effect/vitest";
import { authoringMcpClient, clonesMcpClient, toolReply } from "./support/factory-mcp.ts";
import { parseDefinitionLink } from "@agent-easel/contracts";

async function deepSavedPlacement(
  client: Awaited<ReturnType<typeof authoringMcpClient>>["client"],
) {
  let flow = toolReply(
    await client.callTool({
      name: "factory_create_flow",
      arguments: {
        name: "Deep leaf",
        graph: {
          flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
          blocks: [{ id: "review", name: "Review", kind: "human", position: { x: 400, y: 0 } }],
          connections: [],
        },
      },
    }),
  );
  const placementPath: string[] = [];
  const placementFlowIds: string[] = [];
  for (let index = 32; index >= 0; index--) {
    const blockId = String(index).padEnd(200, "p");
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
  return { flow, placementPath, placementFlowIds };
}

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
  const root = await call("factory_create_flow", {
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
        graph: created.graph,
      },
    }),
  );
  const read = toolReply(
    await client.callTool({ name: "factory_get_flow", arguments: { flowId: created.id } }),
  );
  // Assert
  expect(created.link).toMatchObject({
    label: "Review · Flow · Global",
    target: { kind: "flow", id: created.id, projectId: null, serverId: expect.any(String) },
    url: expect.stringMatching(/^https:\/\/agenteasel\.app\/open#v1\/flow\//),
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
  expect(moved.link.target).toMatchObject({ id: global.id, projectId: first.id });
  expect(duplicate.link.target.id).not.toBe(project.link.target.id);
  expect(imported.agents[0].link).toMatchObject({
    target: { kind: "agent", id: imported.agents[0].id, projectId: first.id },
    label: expect.stringContaining("Project"),
  });
});
