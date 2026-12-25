import { expect, type TestContext } from "@effect/vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { AgentEasel } from "../../src/index.ts";
import { runtimeMcpHandler } from "../../src/runtime-mcp.ts";
import type { RuntimeReply } from "../../src/runtime-types.ts";
import {
  discoveredClones,
  openFactoryWithApprovedT3,
  projectFlowToDuplicate,
} from "./domain-setup.ts";

/**
 * A worker's MCP client on the Factory MCP handler of an open backend, over Streamable HTTP
 * without a listening socket. With `loseCallResponses`, every tool call is answered by Factory but
 * its response never reaches the client.
 */
export async function factoryMcpClient(
  c: TestContext,
  factory: AgentEasel,
  options: { loseCallResponses?: boolean } = {},
) {
  const handler = runtimeMcpHandler(factory.runtime, factory);
  const lost = (init?: RequestInit) =>
    options.loseCallResponses &&
    typeof init?.body === "string" &&
    init.body.includes('"method":"tools/call"');
  const client = new Client({ name: "worker", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://127.0.0.1/mcp"), {
      fetch: async (url, init) => {
        const response = await handler(new Request(url, init));
        if (!lost(init)) return response;
        // Factory finishes answering before the reply is dropped.
        await response.arrayBuffer();
        throw new TypeError("Response lost");
      },
    }),
  );
  c.onTestFinished(() => client.close());
  return client;
}

/** A session's MCP client, without a Block, on a backend connected to a ready T3. */
export async function authoringMcpClient(c: TestContext) {
  const { factory, t3 } = await openFactoryWithApprovedT3(c);
  return { factory, t3, client: await factoryMcpClient(c, factory) };
}

/** A session's MCP client on a backend that discovered two available clones of one repository. */
export async function clonesMcpClient(c: TestContext) {
  const clones = await discoveredClones(c);
  return { ...clones, client: await factoryMcpClient(c, clones.factory) };
}

/** A session's MCP client on `projectFlowToDuplicate`'s backend. */
export async function mcpFlowToDuplicate(c: TestContext) {
  const setup = await projectFlowToDuplicate(c);
  return { ...setup, client: await factoryMcpClient(c, setup.factory) };
}

/** `factory_get_run_image` for one image of the Block's Run. */
export const readRunImage = (client: Client, blockId: string, imageId: string) =>
  client.callTool({ name: "factory_get_run_image", arguments: { blockId, imageId } });

/** `factory_set_run_title`, as the title thread submits its title. */
export const setRunTitle = (client: Client, titleGenerationId: string, title: string) =>
  client.callTool({ name: "factory_set_run_title", arguments: { titleGenerationId, title } });

/** The JSON reply in a Factory tool result's first, text content item. */
export const toolReply = (result: { content: unknown }) =>
  JSON.parse((result.content as [{ text: string }])[0].text);

export const storedFlow = async (client: Client, flowId: string) =>
  toolReply(await client.callTool({ name: "factory_get_flow", arguments: { flowId } }));

const deliveredResult = ({
  reportId: _reportId,
  blockId: _blockId,
  ...result
}: NonNullable<NonNullable<RuntimeReply["inputs"]>["results"]>[number]) => result;

export async function expectBlockInputs(
  c: TestContext,
  factory: AgentEasel,
  blockId: string,
  reason: string,
  inputs: Awaited<ReturnType<AgentEasel["runtime"]["block"]>>["inputs"],
) {
  const args = { blockId };
  const block = await factory.runtime.block({ arguments: args });
  const client = await factoryMcpClient(c, factory);
  const reply = await client.callTool({
    name: "factory_get_block",
    arguments: { ...args, full: true },
  });
  expect(block).toMatchObject({ code: "BLOCK", reason });
  expect(block.inputs).toStrictEqual(inputs);
  expect(reply.isError).toBe(false);
  const mcpBlock = toolReply(reply);
  expect(mcpBlock).toMatchObject({ code: "BLOCK", reason });
  expect(mcpBlock.inputs).toStrictEqual(
    inputs && { ...inputs, results: inputs.results.map(deliveredResult) },
  );
  return block;
}

export const base64 = (data: Uint8Array) => Buffer.from(data).toString("base64");
