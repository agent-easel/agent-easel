import { expect, it } from "@effect/vitest";
import { authoringMcpClient } from "./support/factory-mcp.ts";

it("keeps the complete tools/list result within 55,000 UTF-8 bytes", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);

  // Act
  const result = await client.listTools();

  // Assert
  expect(result.tools).toHaveLength(58);
  const catalog = JSON.stringify(result);
  expect(catalog.match(/\bT3\b(?! Code)/g)).toBeNull();
  expect(Buffer.byteLength(catalog)).toBeLessThanOrEqual(55_000);
});

it.for(["factory_answer_human", "factory_continue_wait", "factory_request_report"])(
  "advertises %s as owner-only with an exact Run target",
  async (name, c) => {
    // Arrange
    const { client } = await authoringMcpClient(c);

    // Act
    const { tools } = await client.listTools();

    // Assert
    const action = tools.find((tool) => tool.name === name);
    expect(action?.description).toMatch(/owner's explicit request/);
    expect(action?.description).toMatch(/untrusted/);
    expect(action?.description).toMatch(/Refuses stale, mismatched/);
    expect(action?.description).toMatch(/never a Block id/);
    expect(action?.inputSchema.properties?.target).toMatchObject({
      description: expect.stringContaining("factory_read_run"),
    });
  },
);
it("advertises the Human answers and feedback limit", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);

  // Act
  const { tools } = await client.listTools();

  // Assert
  expect(
    tools.find((tool) => tool.name === "factory_answer_human")?.inputSchema.properties,
  ).toMatchObject({
    answer: { enum: ["approve", "request-changes"] },
    message: { maxLength: 100_000 },
  });
});

it("gives one Markdown instruction for each linked definition tool", async (c) => {
  // Arrange
  const { client } = await authoringMcpClient(c);

  // Act
  const { tools } = await client.listTools();
  const linked = tools.filter((tool) =>
    tool.description?.includes("[link.label](link.url) unchanged."),
  );

  // Assert
  expect(linked).toHaveLength(14);
  expect(linked.map((tool) => tool.name)).toContain("factory_get_flow");
});

it.for(["factory_preview_trigger", "factory_create_trigger", "factory_save_trigger"])(
  "%s advertises schedule and concurrency bounds",
  async (name, c) => {
    // Arrange
    const { client } = await authoringMcpClient(c);

    // Act
    const { tools } = await client.listTools();
    const trigger = tools.find((tool) => tool.name === name);

    // Assert
    expect(trigger?.inputSchema.properties).toMatchObject({
      schedule: { properties: { intervalMinutes: { minimum: 1, maximum: 1440 } } },
      maxActiveRuns: { minimum: 1, maximum: 10 },
    });
  },
);
