import { assert, expect, it } from "@effect/vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { desktopLinkMaxLength, parseDefinitionLink, type FlowDraft } from "@agent-easel/contracts";
import type { AgentEasel } from "../src/index.ts";
import { mcpArgumentBytes } from "../src/http-support.ts";
import { assertOk } from "./support/domain-setup.ts";
import { factoryMcpClient, toolReply } from "./support/factory-mcp.ts";
import { preparedServer } from "./support/prepared-runner.ts";
import { boundaryPlacementPath } from "./support/flow-block-boundary.ts";

async function boundaryPlacement(factory: AgentEasel) {
  const placementPath = boundaryPlacementPath();
  const flows: FlowDraft[] = [];
  for (let index = 0; index <= placementPath.length; index++)
    flows.push(assertOk(await factory.createFlow({ name: "p" })));
  for (let index = 0; index < placementPath.length; index++) {
    const flow = flows[index]!;
    const blockId = placementPath[index]!;
    assertOk(
      await factory.updateFlow(flow.id, {
        name: flow.name,
        expectedRevision: flow.revision,
        expectedProjectId: null,
        graph: {
          flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [blockId] },
          blocks: [
            {
              id: blockId,
              kind: "subflow",
              name: "p",
              flowId: flows[index + 1]!.id,
              position: { x: 400, y: 0 },
            },
          ],
          connections: [],
        },
      }),
    );
  }
  const leaf = flows.at(-1)!;
  assertOk(
    await factory.updateFlow(leaf.id, {
      name: leaf.name,
      expectedRevision: leaf.revision,
      expectedProjectId: null,
      graph: {
        flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["review"] },
        blocks: [
          {
            id: "review",
            name: "Review",
            kind: "wait",
            duration: { amount: 1, unit: "minutes" },
            position: { x: 400, y: 0 },
          },
        ],
        connections: [],
      },
    }),
  );
  return {
    flowId: flows[0]!.id,
    placementPath,
    placementFlowIds: flows.slice(1).map((flow) => flow.id),
  };
}

it("selector-only headroom reaches ordinary missing-Flow handling without broadening the placement argument budget", async (c) => {
  // Arrange
  const { f } = await preparedServer(c);
  const client = await factoryMcpClient(c, f);
  const args = {
    flowId: "00000000-0000-4000-8000-000000000000",
    placementPath: boundaryPlacementPath(),
    blockId: "review",
  };
  // Act
  const result = await client.callTool({ name: "factory_get_flow", arguments: args });
  // Assert
  expect(mcpArgumentBytes(args)).toBe(2_000_015);
  expect(result.isError).toBe(true);
  expect(toolReply(result).code).toBe("not_found");
});

it(
  "an accepted bulk path at the argument boundary remains exactly retrievable over HTTP with a selector",
  { timeout: 360_000 },
  async (c) => {
    // Arrange
    const { f, mcp } = await preparedServer(c);
    const { flowId, placementPath, placementFlowIds } = await boundaryPlacement(f);
    const direct = await factoryMcpClient(c, f);
    const http = new Client({ name: "boundary-http", version: "1" });
    c.onTestFinished(() => http.close());
    await http.connect(new StreamableHTTPClientTransport(mcp));
    const bulkArgs = { flowId, placementPath };
    const selectedArgs = { ...bulkArgs, blockId: "review" };
    expect(mcpArgumentBytes(bulkArgs)).toBe(1_999_996);
    expect(mcpArgumentBytes(selectedArgs)).toBe(2_000_015);
    // Act
    const bulkResult = await direct.callTool(
      { name: "factory_get_flow", arguments: bulkArgs },
      { timeout: 180_000 },
    );
    const selectedResult = await http.callTool(
      { name: "factory_get_flow", arguments: selectedArgs },
      { timeout: 180_000 },
    );
    // Assert
    expect(bulkResult.isError).toBe(false);
    const bulk = toolReply(bulkResult);
    expect(bulk.link.target.id).toBe(flowId);
    expect(bulk.blockInspection.blocks).toHaveLength(1);
    expect(bulk.blockInspection.linkCoverage).toMatchObject({
      returned: 0,
      omitted: 1,
      truncated: true,
    });
    expect(selectedResult.isError).toBe(false);
    const selected = toolReply(selectedResult);
    expect(selected.blockInspection.blocks).toHaveLength(1);
    const link = selected.blockInspection.blocks[0].link;
    expect(link.target).toMatchObject({
      id: flowId,
      blockId: "review",
      placementPath,
      placementFlowIds,
    });
    expect(link.url.length).toBeLessThanOrEqual(desktopLinkMaxLength);
    expect(parseDefinitionLink(link.url)).toEqual(link.target);
    const content = selectedResult.content[0];
    assert(content?.type === "text");
    expect(Buffer.byteLength(content.text)).toBeLessThan(12 * 1024 * 1024);
  },
);
