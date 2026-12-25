import { assert, expect, it } from "@effect/vitest";
import { parseDefinitionLink } from "@agent-easel/contracts";
import { prepared } from "./support/prepared-runner.ts";
import { startedRun } from "./support/chat-runs.ts";
import { factoryMcpClient, toolReply } from "./support/factory-mcp.ts";
import { workerAtWork } from "./support/scenarios.ts";

it("advertises core Worker tools within the 450-byte description budget", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);
  const names = [
    "factory_get_block",
    "factory_update_block",
    "factory_get_run",
    "factory_get_run_image",
    "factory_set_run_title",
    "factory_get_condition_arrivals",
    "factory_get_join",
    "factory_get_subflow_invocations",
  ];

  // Act
  const { tools } = await client.listTools();

  // Assert
  const sizes = names.map((name) => ({
    name,
    bytes: Buffer.byteLength(tools.find((tool) => tool.name === name)?.description ?? "", "utf8"),
  }));
  expect(sizes.filter(({ bytes }) => bytes === 0 || bytes > 450)).toEqual([]);
});

it("normal MCP Run lookup and worker reads return the same stable EASEL link without changing the Run", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const workerRun = await workerAtWork(fixture.world, {
    ...fixture.input,
    title: "Same title",
    input: "😀".repeat(2_001),
  });
  const initial = await fixture.f.getRun(workerRun.runId);
  assert(initial.ok);
  const run = initial.value;
  const other = await startedRun(fixture, {
    requestId: "other",
    title: "Same title",
    createdAt: "2026-11-07T08:01:00.000Z",
  });
  const client = await factoryMcpClient(c, fixture.f);
  const before = await fixture.f.getRun(run.id);
  assert(before.ok);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBe(false);
    return toolReply(result);
  };
  // Act
  const read = await call("factory_read_run", { run: `EASEL-${run.number}` });
  const byId = await call("factory_read_run", { run: run.id });
  const listed = await call("factory_list_runs", {});
  const worker = await call("factory_get_run", { blockId: workerRun.blockId });
  const block = await call("factory_get_block", { blockId: workerRun.blockId });
  // Assert
  expect(read.run.link).toStrictEqual({
    label: `EASEL-${run.number} · Same title · Run · Project ${fixture.project.title}`,
    url: expect.stringMatching(/^https:\/\/agenteasel\.app\/open#v1\/run\//),
  });
  expect(parseDefinitionLink(read.run.link.url)).toMatchObject({
    kind: "run",
    id: run.id,
    projectId: fixture.project.id,
  });
  expect(byId.run.link).toEqual(read.run.link);
  const listedRun = (number: number | null) =>
    listed.runs.find((entry: { number: number }) => entry.number === number);
  expect(listedRun(run.number).link).toEqual(read.run.link);
  expect(listedRun(other.number).link.url).not.toBe(read.run.link.url);
  expect(worker.link).toEqual(read.run.link);
  expect(worker.input).toEqual({ text: "😀".repeat(2_000), truncated: true, length: 2_001 });
  expect(block.link.label).toContain(`EASEL-${run.number}`);
  const blockTarget = parseDefinitionLink(block.link.url);
  assert(blockTarget?.kind === "run-block");
  expect(blockTarget).toMatchObject({
    id: run.id,
    blockId: run.blocks[0]!.blockId,
    invocationId: null,
    projectId: fixture.project.id,
  });
  expect(await fixture.f.getRunBlockLocation(run.id, blockTarget.blockId)).toEqual({
    ok: true,
    value: { blockId: run.blocks[0]!.blockId, invocationId: null },
  });
  expect(await fixture.f.getRunBlockLocation(other.id, "missing")).toEqual({
    ok: true,
    value: null,
  });
  expect(await fixture.f.getRunBlockLocation("missing-run", blockTarget.blockId)).toEqual({
    ok: true,
    value: null,
  });
  expect(await fixture.f.getRun(run.id)).toEqual(before);
  assert((await fixture.f.renameRun(run.id, { title: "Renamed execution" })).ok);
  assert((await fixture.f.archiveRun(run.id)).ok);
  const archived = await call("factory_read_run", { run: run.id });
  const archivedList = await call("factory_list_runs", { lifecycle: ["archived"] });
  expect(archived.run.link.url).toBe(read.run.link.url);
  expect(archived.run.link.label).toContain(`EASEL-${run.number} · Renamed execution`);
  expect(archived.run.lifecycle).toBe("archived");
  expect(archivedList.runs[0].link).toEqual(archived.run.link);
});

it("failed Run references never receive a navigation link and tool discovery explains returned links", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const worker = await workerAtWork(fixture.world, fixture.input);
  const other = await startedRun(fixture, {
    requestId: "other",
    title: "Other",
    createdAt: "2026-11-07T08:01:00.000Z",
  });
  const client = await factoryMcpClient(c, fixture.f);
  // Act
  const missing = await client.callTool({
    name: "factory_read_run",
    arguments: { run: "missing" },
  });
  const missingBlock = await client.callTool({
    name: "factory_get_block",
    arguments: { blockId: "missing" },
  });
  const mismatch = await client.callTool({
    name: "factory_get_run",
    arguments: { blockId: worker.blockId, run: other.id },
  });
  const discovery = await client.listTools();
  // Assert
  expect(missing.isError).toBe(true);
  expect(toolReply(missing).link).toBeUndefined();
  expect(missingBlock.isError).toBe(true);
  expect(toolReply(missingBlock).link).toBeUndefined();
  expect(mismatch.isError).toBe(true);
  expect(toolReply(mismatch).code).toBe("RUN_REFERENCE_MISMATCH");
  expect(toolReply(mismatch).link).toBeUndefined();
  const description = (name: string) =>
    discovery.tools.find((tool) => tool.name === name)?.description;
  const guidance = "Show links as [label](url) unchanged, with EASEL-N.";
  expect(description("factory_list_runs")).toContain(guidance);
  expect(description("factory_read_run")).toContain(guidance);
  expect(description("factory_get_run")).toContain(guidance);
  expect(description("factory_get_block")).toContain(guidance);
  expect(description("factory_get_run")).toContain("cut to {text, truncated, length}");
});
