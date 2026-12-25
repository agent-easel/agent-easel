import { assert, expect, it, type TestContext } from "@effect/vitest";
import { compactResult } from "../src/mcp-replies.ts";
import { factoryMcpClient, toolReply } from "./support/factory-mcp.ts";
import { prepared } from "./support/prepared-runner.ts";
import {
  resultReported,
  workerAtWork,
  workingReported,
  type ScenarioAgentBlock,
} from "./support/scenarios.ts";

const REVISIT_INSTRUCTION = "Verify the fixes and the newly affected scope.";
const RESULT = "Implemented the requested result.";

const compacted = (name: string, reply: object, isError = false) =>
  toolReply(
    compactResult(name, { isError, content: [{ type: "text", text: JSON.stringify(reply) }] }, {}),
  );

async function secondVisit(c: TestContext, revisitContext: ScenarioAgentBlock["revisitContext"]) {
  const setup = await prepared(c, {
    revisit: true,
    revisitContext,
    revisitInstruction: REVISIT_INSTRUCTION,
  });
  const worker = await resultReported(setup.world, await workerAtWork(setup.world, setup.input));
  assert((await setup.f.reconcileRuns()).ok);
  return { ...setup, worker, read: await blockReader(c, setup.f, worker.blockId) };
}

async function blockReader(
  c: TestContext,
  factory: Awaited<ReturnType<typeof prepared>>["f"],
  blockId: string,
) {
  const client = await factoryMcpClient(c, factory);
  return async (args: Record<string, unknown> = {}) =>
    toolReply(
      await client.callTool({ name: "factory_get_block", arguments: { blockId, ...args } }),
    );
}

it("a later visit's Block read leaves out what its message carried, and full returns it", async (c) => {
  // Arrange
  const { read, input } = await secondVisit(c, "keep");

  // Act
  const lean = await read();
  const full = await read({ full: true });

  // Assert
  expect(lean).toStrictEqual({
    code: "BLOCK",
    blockName: "Entry worker",
    state: expect.any(String),
    visit: 2,
    reason: "feedback",
    allowedTransitions: ["working", "finished"],
    exits: expect.arrayContaining([{ name: "Done", messageRequired: false }]),
    inputs: {
      images: [],
      results: [
        { blockName: "Entry worker", exitName: expect.any(String), threadLink: expect.any(String) },
      ],
    },
    omitted: expect.stringContaining("full: true"),
  });
  expect(full).toMatchObject({
    visit: 2,
    revisitInstruction: REVISIT_INSTRUCTION,
    link: { url: expect.any(String) },
    inputs: { input: input.input, results: [{ message: RESULT }], feedback: null },
  });
  expect(full).not.toHaveProperty("omitted");
});

it("a first visit's Block read is whole until its first report", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const worker = await workerAtWork(setup.world, setup.input);
  const read = await blockReader(c, setup.f, worker.blockId);

  // Act
  const before = await read();
  await workingReported(setup.world, worker, "Writing the tests.");
  const after = await read();

  // Assert
  expect(before).toMatchObject({ visit: 1, inputs: { input: setup.input.input } });
  expect(before).not.toHaveProperty("omitted");
  expect(after).toMatchObject({ visit: 1, omitted: expect.any(String) });
  expect(after.inputs).toStrictEqual({ images: [], results: [] });
  expect(await read({ full: true })).toStrictEqual({ ...before, state: after.state });
});

it("a fresh-context later visit reads its Block whole, because its thread starts empty", async (c) => {
  // Arrange
  const { read, input } = await secondVisit(c, "fresh");

  // Act
  const reply = await read();

  // Assert
  expect(reply).toMatchObject({
    visit: 2,
    revisitInstruction: REVISIT_INSTRUCTION,
    inputs: { input: input.input, results: [{ message: RESULT }] },
  });
  expect(reply).not.toHaveProperty("omitted");
});

it.for(["yes", 1, null])("factory_get_block refuses full %j", async (full, c) => {
  // Arrange
  const setup = await prepared(c);
  const worker = await workerAtWork(setup.world, setup.input);
  const client = await factoryMcpClient(c, setup.f);

  // Act
  const result = await client.callTool({
    name: "factory_get_block",
    arguments: { blockId: worker.blockId, full },
  });

  // Assert
  expect(result.isError).toBe(true);
  expect(toolReply(result).code).toBe("INVALID_ARGUMENT");
});

it("an exit keeps its id while its name is blank, shared or another exit's id", () => {
  // Arrange
  const exit = (id: string, name: string) => ({ id, name, messageRequired: false });

  // Act
  const reply = compacted("factory_get_block", {
    code: "BLOCK",
    exits: [
      exit("a", "Done"),
      exit("b", "Done"),
      exit("c", ""),
      exit("d", "e"),
      exit("e", "Blocked"),
    ],
    inputs: { input: "Go", images: [], results: [], feedback: null },
  });

  // Assert
  expect(reply.exits.map((entry: { id?: string }) => entry.id)).toStrictEqual([
    "a",
    "b",
    "c",
    "d",
    undefined,
  ]);
});

it("a Run without a number keeps its id, and cut text keeps its length", () => {
  // Arrange
  const cut = { text: "Improve", truncated: true, length: 2_100 };

  // Act
  const reply = compacted("factory_read_run", {
    run: { id: "historical", number: null, title: "Old", prompt: cut },
    problems: { total: 0, entries: [] },
  });

  // Assert
  expect(reply).toStrictEqual({ run: { id: "historical", title: "Old", prompt: cut } });
});

it("a refused call keeps its whole reply", () => {
  // Arrange
  const refusal = { code: "not_found", message: "No such Run.", issues: [], next: null };

  // Act
  const reply = compacted("factory_read_run", refusal, true);

  // Assert
  expect(reply).toStrictEqual(refusal);
});
