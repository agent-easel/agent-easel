import { expect, it } from "@effect/vitest";
import { authoringMcpClient, clonesMcpClient, toolReply } from "./support/factory-mcp.ts";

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
