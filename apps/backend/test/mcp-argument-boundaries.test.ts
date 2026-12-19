import { expect, it } from "@effect/vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { parseDefinitionLink } from "@agent-easel/contracts";
import { runtimeMcpHandler } from "../src/runtime-mcp.ts";
import { MCP_ARGUMENTS_LIMIT_BYTES, mcpArgumentBytes } from "../src/http-support.ts";
import {
  MCP_FLOW_BLOCK_ID_LIMIT,
  MCP_FLOW_BLOCK_SELECTION_ARGUMENTS_LIMIT_BYTES,
} from "../src/mcp-argument-limits.ts";
import { STAGE_REQUEST_LIMIT_BYTES } from "../src/launch-tools.ts";
import { toolReply } from "./support/factory-mcp.ts";
import { preparedServer } from "./support/prepared-runner.ts";
import {
  boundaryArguments,
  boundaryPlacementPath,
  missingBoundaryFlowId,
} from "./support/flow-block-boundary.ts";

type Handler = ReturnType<typeof runtimeMcpHandler>;

const requestBody = (name: string, args: Record<string, unknown>) =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });

async function rawCall(handler: Handler, name: string, args: Record<string, unknown>) {
  const response = await handler(
    new Request("http://127.0.0.1/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: requestBody(name, args),
    }),
  );
  const text = await response.text();
  const event = text.split("\n").find((line) => line.startsWith("data: "));
  return JSON.parse(event ? event.slice(6) : text).result;
}

for (const [label, blockId, bytes] of [
  ["JSON escapes", "\u0001".repeat(2048), 2_012_301],
  ["BMP UTF-8", "界".repeat(2048), 2_006_157],
  ["astral UTF-8", "😀".repeat(1024), 2_004_109],
  ["quotes and slashes", '"\\'.repeat(1024), 2_004_109],
] as const) {
  it(`exact-selector headroom accounts for ${label} without changing the base placement ceiling`, async (c) => {
    // Arrange
    const { f, mcp } = await preparedServer(c);
    const handler = runtimeMcpHandler(f.runtime, f);
    const http = new Client({ name: "selector-ceiling", version: "1" });
    c.onTestFinished(() => http.close());
    await http.connect(new StreamableHTTPClientTransport(mcp));
    const args = { ...boundaryArguments(), blockId };
    // Act
    const result = await rawCall(handler, "factory_get_flow", args);
    const httpResult = await http.callTool({ name: "factory_get_flow", arguments: args });
    // Assert
    expect(mcpArgumentBytes(boundaryArguments())).toBe(2_000_000);
    expect(blockId.length).toBe(MCP_FLOW_BLOCK_ID_LIMIT);
    expect(MCP_FLOW_BLOCK_SELECTION_ARGUMENTS_LIMIT_BYTES).toBe(2_012_301);
    expect(mcpArgumentBytes(args)).toBe(bytes);
    expect(result.isError).toBe(true);
    expect(toolReply(result).code).toBe("not_found");
    expect(httpResult.isError).toBe(true);
    expect(toolReply(httpResult).code).toBe("not_found");
  });
}

it("bulk, oversized base placement, oversized selector and unrelated tools retain their original rejection boundary", async (c) => {
  // Arrange
  const { f } = await preparedServer(c);
  const handler = runtimeMcpHandler(f.runtime, f);
  const bulkOver = boundaryArguments(undefined, 1);
  const selectorOver = { ...boundaryArguments(), blockId: "x".repeat(2049) };
  const selectedBaseOver = { ...bulkOver, blockId: "review" };
  const unrelated = { agentId: "x".repeat(MCP_ARGUMENTS_LIMIT_BYTES) };
  // Act
  const exact = await rawCall(handler, "factory_get_flow", boundaryArguments());
  const bulk = await rawCall(handler, "factory_get_flow", bulkOver);
  const base = await rawCall(handler, "factory_get_flow", selectedBaseOver);
  const selector = await rawCall(handler, "factory_get_flow", selectorOver);
  const agent = await rawCall(handler, "factory_get_agent", unrelated);
  // Assert
  expect(mcpArgumentBytes(bulkOver)).toBe(2_000_001);
  expect(mcpArgumentBytes(selectorOver)).toBeLessThan(
    MCP_FLOW_BLOCK_SELECTION_ARGUMENTS_LIMIT_BYTES,
  );
  expect(toolReply(exact).code).toBe("not_found");
  expect(toolReply(bulk).issues).toMatchObject([{ code: "request_too_large" }]);
  expect(toolReply(base).issues).toMatchObject([{ code: "request_too_large" }]);
  expect(toolReply(selector).issues).toMatchObject([{ code: "request_too_large" }]);
  expect(toolReply(agent).issues).toMatchObject([{ code: "request_too_large" }]);
});

it("unsupported fields cannot borrow exact-selector headroom", async (c) => {
  // Arrange
  const { f } = await preparedServer(c);
  const handler = runtimeMcpHandler(f.runtime, f);
  const placementPath = boundaryPlacementPath();
  placementPath[placementPath.length - 1] = placementPath.at(-1)!.slice(0, -10);
  const base = { flowId: missingBoundaryFlowId, placementPath, extra: 0 };
  const args = { ...base, blockId: "\u0001".repeat(200) };
  // Act
  const result = await rawCall(handler, "factory_get_flow", args);
  // Assert
  expect(mcpArgumentBytes(base)).toBeLessThan(MCP_ARGUMENTS_LIMIT_BYTES);
  expect(mcpArgumentBytes(args)).toBeGreaterThan(MCP_ARGUMENTS_LIMIT_BYTES);
  expect(toolReply(result).issues).toMatchObject([{ code: "request_too_large" }]);
});

it("normal and missing root selectors keep their existing MCP results and readonly semantics", async (c) => {
  // Arrange
  const { f, flow, mcp } = await preparedServer(c);
  const client = new Client({ name: "normal-selector", version: "1" });
  c.onTestFinished(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(mcp));
  const before = await f.getFlow(flow.id);
  // Act
  const normal = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: flow.id, blockId: "worker" },
    }),
  );
  const missing = toolReply(
    await client.callTool({
      name: "factory_get_flow",
      arguments: { flowId: flow.id, blockId: "missing" },
    }),
  );
  // Assert
  expect(normal.blockInspection.blocks).toHaveLength(1);
  expect(parseDefinitionLink(normal.blockInspection.blocks[0].link.url)).toMatchObject({
    id: flow.id,
    blockId: "worker",
  });
  expect(missing.blockInspection.blocks).toEqual([]);
  expect(await f.getFlow(flow.id)).toEqual(before);
});

it("the unchanged finite MCP envelope ceiling rejects both declared and streamed oversize bodies before parsing", async (c) => {
  // Arrange
  const { f } = await preparedServer(c);
  const handler = runtimeMcpHandler(f.runtime, f);
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  // Act
  const declared = await handler(
    new Request("http://127.0.0.1/mcp", {
      method: "POST",
      headers: { ...headers, "content-length": String(STAGE_REQUEST_LIMIT_BYTES + 1) },
      body: "{}",
    }),
  );
  const streamed = await handler(
    new Request("http://127.0.0.1/mcp", {
      method: "POST",
      headers,
      body: " ".repeat(STAGE_REQUEST_LIMIT_BYTES + 1),
    }),
  );
  // Assert
  expect(STAGE_REQUEST_LIMIT_BYTES).toBeGreaterThan(
    MCP_FLOW_BLOCK_SELECTION_ARGUMENTS_LIMIT_BYTES + 4096,
  );
  expect(declared.status).toBe(413);
  expect(streamed.status).toBe(413);
});

it("the real HTTP listener preserves the same envelope ceiling", async (c) => {
  // Arrange
  const { mcp } = await preparedServer(c);
  // Act
  const response = await fetch(mcp, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: " ".repeat(STAGE_REQUEST_LIMIT_BYTES + 1),
  });
  // Assert
  expect(response.status).toBe(413);
});
