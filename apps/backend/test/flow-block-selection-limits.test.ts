import { assert, expect, it } from "@effect/vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { desktopLinkMaxLength, parseDefinitionLink } from "@agent-easel/contracts";
import { mcpArgumentBytes } from "../src/http-support.ts";
import { factoryMcpClient, toolReply } from "./support/factory-mcp.ts";
import { preparedServer } from "./support/prepared-runner.ts";
import { boundaryPlacementPath, saveBoundaryPlacement } from "./support/flow-block-boundary.ts";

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

it("an accepted bulk path at the argument boundary remains exactly retrievable over HTTP with a selector", async (c) => {
  // Arrange
  const { f, mcp, databasePath } = await preparedServer(c);
  const { flowId, placementPath, placementFlowIds } = await saveBoundaryPlacement(databasePath);
  const direct = await factoryMcpClient(c, f);
  const http = new Client({ name: "boundary-http", version: "1" });
  c.onTestFinished(() => http.close());
  await http.connect(new StreamableHTTPClientTransport(mcp));
  const bulkArgs = { flowId, placementPath };
  const selectedArgs = { ...bulkArgs, blockId: "review" };
  expect(mcpArgumentBytes(bulkArgs)).toBe(1_999_996);
  expect(mcpArgumentBytes(selectedArgs)).toBe(2_000_015);
  // Act
  const bulkResult = await direct.callTool({ name: "factory_get_flow", arguments: bulkArgs });
  const selectedResult = await http.callTool({
    name: "factory_get_flow",
    arguments: selectedArgs,
  });
  // Assert
  expect(bulkResult.isError).toBe(false);
  const bulk = toolReply(bulkResult);
  expect(parseDefinitionLink(bulk.link.url)).toMatchObject({ kind: "flow", id: flowId });
  expect(bulk.blockInspection.blocks).toHaveLength(1);
  expect(bulk.blockInspection.blocks[0].link).toBeUndefined();
  expect(bulk.blockInspection.linkCoverage).toMatchObject({
    returned: 0,
    omitted: 1,
    truncated: true,
  });
  expect(selectedResult.isError).toBe(false);
  const selected = toolReply(selectedResult);
  expect(selected.blockInspection.blocks).toHaveLength(1);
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
});
