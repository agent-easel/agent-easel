import { assert, expect, it } from "@effect/vitest";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { failure } from "../src/result.ts";
import { prepared } from "./support/prepared-runner.ts";
import { base64, factoryMcpClient, toolReply } from "./support/factory-mcp.ts";
import { screenshots } from "./support/run-images.ts";
import { assertOk } from "./support/domain-setup.ts";
import { enableRunTitles, projectWorkerFlow, sha256Hex } from "./support/scenarios.ts";

/** factory_start_run arguments for the prepared Project and Flow. */
const startArguments = (fixture: Awaited<ReturnType<typeof prepared>>) => ({
  requestId: "conversation-start-1",
  projectId: fixture.project.id,
  flowId: fixture.flow.id,
  input: "  \nImprove search\nKeep it accessible.  ",
});

it("a session without a Block starts a text Run with an automatic title and receives the accepted Run's identity", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: startArguments(fixture),
  });

  // Assert
  expect(result.isError).toBe(false);
  const reply = toolReply(result);
  expect(reply).toMatchObject({
    status: "accepted",
    run: {
      number: 1,
      title: "Improve search",
      project: { id: fixture.project.id, workspaceRoot: fixture.project.workspaceRoot },
      flow: { id: fixture.flow.id, name: fixture.flow.name },
    },
  });
  const run = await fixture.f.getRun(reply.run.id);
  assert(run.ok);
  expect(run.value.input).toBe("  \nImprove search\nKeep it accessible.  ");
  expect(run.value.titleProvenance).toBe("automatic");
});

it("a session Start while Generate Run titles is on records a pending generation for its automatic title", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: startArguments(fixture),
  });

  // Assert
  expect(result.isError).toBe(false);
  const run = await fixture.f.getRun(toolReply(result).run.id);
  assert(run.ok);
  expect(run.value.titleGeneration).toMatchObject({
    state: "pending",
    automaticTitle: "Improve search",
    modelLabel: "Codex · GPT 6.1 Sol",
  });
});

it("a session Start of a bare issue reference receives its accepted automatic title while the Run takes the derived title", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: { ...startArguments(fixture), input: "#42" },
  });

  // Assert
  expect(result.isError).toBe(false);
  const reply = toolReply(result);
  expect(reply.run.title).toBe("#42");
  const run = await fixture.f.getRun(reply.run.id);
  assert(run.ok);
  expect(run.value.title).toBe("GH-42");
});

it("the Project listing tells a conversation that Generate Run titles is on, so its review can say the title may be replaced", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({ name: "factory_list_projects", arguments: {} });

  // Assert
  expect(result.isError).toBe(false);
  expect(toolReply(result).generateRunTitles).toBe(true);
});

it("a Project listing that cannot read Generate Run titles reports it unknown with a problem instead of off, so the review still says the title may be replaced", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const client = await factoryMcpClient(c, {
    ...fixture.f,
    getRunTitleSetting: async () =>
      failure("internal", "AgentEasel could not complete the operation."),
  });

  // Act
  const result = await client.callTool({ name: "factory_list_projects", arguments: {} });

  // Assert
  expect(result.isError).toBe(false);
  const reply = toolReply(result);
  expect(reply.generateRunTitles).toBeNull();
  expect(reply.problem).toContain("Generate Run titles");
  expect(reply.projects).toHaveLength(1);
});

it("the conversation's repository root identifies its Project while another clone stays distinct", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const clone = join(fixture.h.processHome, "neutral-clone");
  await mkdir(clone);
  const other = await fixture.f.addRepository({ path: clone });
  assert(other.ok);
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_list_projects",
    arguments: { workspaceRoot: `${fixture.project.workspaceRoot}/` },
  });

  // Assert
  const reply = toolReply(result);
  expect(reply.match).toMatchObject({ status: "matched", projectId: fixture.project.id });
  expect(reply.projects.map((project: { id: string }) => project.id).sort()).toStrictEqual(
    [fixture.project.id, other.value.id].sort(),
  );
});

it("an unregistered repository root is explained without selecting or registering a Project", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_list_projects",
    arguments: { workspaceRoot: join(fixture.h.processHome, "unregistered") },
  });

  // Assert
  const reply = toolReply(result);
  expect(reply.match.status).toBe("none");
  expect(reply.match.projectId).toBeUndefined();
  const catalog = await fixture.f.listProjects();
  assert(catalog.ok);
  expect(catalog.value.projects).toHaveLength(1);
});

it("an unavailable Project for the conversation's root is explained instead of matched", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  fixture.t3.projects.catalog = [];
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_list_projects",
    arguments: { workspaceRoot: fixture.project.workspaceRoot },
  });

  // Assert
  const reply = toolReply(result);
  expect(reply.match.status).toBe("unavailable");
  expect(reply.match.projectId).toBeUndefined();
});

it("a new request identity with the same prompt starts another Run", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);
  const first = toolReply(
    await client.callTool({ name: "factory_start_run", arguments: startArguments(fixture) }),
  );

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: { ...startArguments(fixture), requestId: "conversation-start-2" },
  });

  // Assert
  expect(result.isError).toBe(false);
  expect(toolReply(result).run.id).not.toBe(first.run.id);
});

it("a rejected Start explains its problem and creates no Run", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: { ...startArguments(fixture), projectId: "unknown-project" },
  });

  // Assert
  expect(result.isError).toBe(true);
  expect(toolReply(result)).toMatchObject({
    code: "validation",
    issues: [{ code: "project_connection" }],
  });
  const navigation = await fixture.f.listRunNavigation();
  assert(navigation.ok);
  expect(navigation.value).toStrictEqual([]);
});

it("a Start of a Flow another Project owns is refused with a next step to list this Project's Flows, and creates no Run", async (c) => {
  // Arrange
  const fixture = await prepared(c, projectWorkerFlow);
  const other = assertOk(await fixture.f.addRepository({ path: "/repos/other" }));
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: { ...startArguments(fixture), projectId: other.id },
  });

  // Assert
  expect(result.isError).toBe(true);
  expect(toolReply(result)).toStrictEqual({
    code: "validation",
    message: expect.any(String),
    issues: [{ code: "flow_project_mismatch", path: "flowId", message: expect.any(String) }],
    next: "No Run was created. Offer the user the Flows from factory_list_flows with this projectId, or the Flow's owning Project; changing a Flow's owning Project is their separate decision.",
  });
  expect(await fixture.f.listRuns(other.id)).toStrictEqual({ ok: true, value: [] });
  expect(fixture.t3.threads.launches.size).toBe(0);
});

it("a Start whose reply was lost returns the same Run with its title provenance when retried after restart, without another worker launch", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const lossy = await factoryMcpClient(c, fixture.f, { loseCallResponses: true });
  await expect(
    lossy.callTool({ name: "factory_start_run", arguments: startArguments(fixture) }),
  ).rejects.toThrow();
  await fixture.f.reconcileRuns();
  const navigation = await fixture.f.listRunNavigation();
  assert(navigation.ok);
  await fixture.f.close();
  const restored = await fixture.h.open({ t3: fixture.t3, connectionRetryMs: 60_000 });
  const client = await factoryMcpClient(c, restored);

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: startArguments(fixture),
  });

  // Assert
  expect(result.isError).toBe(false);
  expect(toolReply(result).run.id).toBe(navigation.value[0]!.id);
  const run = await restored.getRun(navigation.value[0]!.id);
  assert(run.ok);
  expect(run.value.titleProvenance).toBe("automatic");
  expect(fixture.t3.threads.launches.size).toBe(1);
});

it("a session Start accepted before title provenance existed replays to its Run with legacy provenance when retried after the upgrade", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { requestId, projectId, flowId, input } = startArguments(fixture);
  const accepted = await fixture.f.startRun({
    requestId,
    projectId,
    flowId,
    input,
    title: "Improve search",
    createdAt: "2026-11-07T08:00:00.000Z",
  });
  assert(accepted.ok);
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: startArguments(fixture),
  });

  // Assert
  expect(result.isError).toBe(false);
  expect(toolReply(result).run.id).toBe(accepted.value.id);
  const run = await fixture.f.getRun(accepted.value.id);
  assert(run.ok);
  expect(run.value.titleProvenance).toBe("legacy");
});

it("changed content under an accepted request identity is refused as a conflict", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);
  await client.callTool({ name: "factory_start_run", arguments: startArguments(fixture) });

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: { ...startArguments(fixture), input: "Improve search\nAnd the filters." },
  });

  // Assert
  expect(result.isError).toBe(true);
  expect(toolReply(result)).toMatchObject({
    code: "conflict",
    issues: [{ code: "start_key_conflict" }],
  });
});

it("Start warns about a closed issue URL and a merged closing PR for a local issue before creating a Run", async (c) => {
  // Arrange
  const f = await prepared(c);
  const repo = f.github.nameRepository(f.project.workspaceRoot, "example/project");
  const closed = f.github.openIssue(repo, { number: 5, title: "Done" });
  closed.open = false;
  f.github.openIssue(repo, { number: 6, title: "Shipped" }).mergedClosingPr =
    "https://github.com/example/project/pull/7";
  const input = { ...startArguments(f), input: `Check ${closed.url} and #6.` };

  // Act
  const warning = await f.f.startTextRun(input);

  // Assert
  expect(warning).toMatchObject({
    ok: false,
    error: {
      issues: [
        { code: "completed_issue", message: "example/project#5 is already closed." },
        {
          code: "completed_issue",
          message:
            "example/project#6 has a merged closing pull request at https://github.com/example/project/pull/7.",
        },
      ],
    },
  });
  expect(await f.f.listRunNavigation()).toEqual({ ok: true, value: [] });
});

it.for(["EASEL-18", "#EASEL-18"])(
  "Start does not treat %s as a GitHub issue",
  async (reference, c) => {
    // Arrange
    const f = await prepared(c);
    const repo = f.github.nameRepository(f.project.workspaceRoot, "example/project");
    const closed = f.github.openIssue(repo, { number: 18, title: "Done" });
    closed.open = false;

    // Act
    const started = await f.f.startTextRun({
      ...startArguments(f),
      input: "Continue " + reference,
    });

    // Assert
    expect(started.ok).toBe(true);
  },
);

it("Start warns when #18 names a closed GitHub issue", async (c) => {
  // Arrange
  const f = await prepared(c);
  const repo = f.github.nameRepository(f.project.workspaceRoot, "example/project");
  const closed = f.github.openIssue(repo, { number: 18, title: "Done" });
  closed.open = false;

  // Act
  const started = await f.f.startTextRun({ ...startArguments(f), input: "Continue #18." });

  // Assert
  expect(started).toMatchObject({ ok: false, error: { issues: [{ code: "completed_issue" }] } });
});

const stageScreenshot = async (
  client: Awaited<ReturnType<typeof factoryMcpClient>>,
  image: { name: string; data: Uint8Array },
) =>
  toolReply(
    await client.callTool({
      name: "factory_stage_run_image",
      arguments: { mimeType: "image/png", dataBase64: base64(image.data) },
    }),
  );

const imageStartArguments = (fixture: Awaited<ReturnType<typeof prepared>>) => ({
  ...startArguments(fixture),
  title: "Fix Settings",
  images: [
    { sha256: sha256Hex(screenshots.red.data), name: screenshots.red.name },
    { sha256: sha256Hex(screenshots.green.data), name: screenshots.green.name },
  ],
});

it("a session starts a Run with its own title and staged images, and the workers receive the images in order", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);
  await stageScreenshot(client, screenshots.red);
  await stageScreenshot(client, screenshots.green);

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: imageStartArguments(fixture),
  });

  // Assert
  expect(result.isError).toBe(false);
  const reply = toolReply(result);
  expect(reply.run.title).toBe("Fix Settings");
  const run = await fixture.f.getRun(reply.run.id);
  assert(run.ok);
  expect(run.value.title).toBe("Fix Settings");
  expect(run.value.titleProvenance).toBe("manual");
  expect(run.value.images.map((image) => image.name)).toStrictEqual([
    "screenshot.png",
    "mockup.png",
  ]);
  await fixture.f.reconcileRuns();
  const [launch] = [...fixture.t3.threads.launches.values()].map((entry) => entry.payload);
  expect(launch!.attachments?.map((attachment) => attachment.name)).toStrictEqual([
    "image-1-screenshot.png",
    "image-2-mockup.png",
  ]);
});

it("an identical image Start retried after a lost receipt returns the same Run, and a changed title, prompt or image order conflicts", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const lossy = await factoryMcpClient(c, fixture.f, { loseCallResponses: true });
  const client = await factoryMcpClient(c, fixture.f);
  await stageScreenshot(client, screenshots.red);
  await stageScreenshot(client, screenshots.green);
  const start = imageStartArguments(fixture);
  await expect(lossy.callTool({ name: "factory_start_run", arguments: start })).rejects.toThrow();

  // Act
  const retry = await client.callTool({ name: "factory_start_run", arguments: start });
  const changes = await Promise.all(
    [
      { ...start, title: "Fix Preferences" },
      { ...start, input: "Different prompt" },
      { ...start, images: [...start.images].reverse() },
      { ...start, images: start.images.slice(0, 1) },
    ].map((changed) => client.callTool({ name: "factory_start_run", arguments: changed })),
  );

  // Assert
  expect(retry.isError).toBe(false);
  const navigation = await fixture.f.listRunNavigation();
  assert(navigation.ok);
  expect(navigation.value).toHaveLength(1);
  expect(toolReply(retry).run.id).toBe(navigation.value[0]!.id);
  expect(changes.map((changed) => changed.isError)).toStrictEqual([true, true, true, true]);
  expect(changes.map((changed) => toolReply(changed).issues[0].code)).toStrictEqual(
    Array(4).fill("start_key_conflict"),
  );
});

it("a Start naming an image AgentEasel does not hold, or on a T3 Code without attachments, creates no Run", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);
  const missing = await client.callTool({
    name: "factory_start_run",
    arguments: imageStartArguments(fixture),
  });
  await stageScreenshot(client, screenshots.red);
  await stageScreenshot(client, screenshots.green);
  fixture.t3.contract.support.attachmentLimit = null;

  // Act
  const unsupported = await client.callTool({
    name: "factory_start_run",
    arguments: { ...imageStartArguments(fixture), requestId: "conversation-start-2" },
  });

  // Assert
  expect(toolReply(missing)).toMatchObject({
    code: "validation",
    issues: [{ code: "image_not_staged" }],
  });
  expect(toolReply(unsupported)).toMatchObject({
    code: "validation",
    issues: [{ code: "attachments_unsupported" }],
  });
  const navigation = await fixture.f.listRunNavigation();
  assert(navigation.ok);
  expect(navigation.value).toStrictEqual([]);
});

it("staging refuses content that is not the declared image and takes no host path", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const notAnImage = await client.callTool({
    name: "factory_stage_run_image",
    arguments: { mimeType: "image/png", dataBase64: base64(new TextEncoder().encode("hello")) },
  });
  const path = await client.callTool({
    name: "factory_stage_run_image",
    arguments: { mimeType: "image/png", path: "/etc/hosts" },
  });
  const notBase64 = await client.callTool({
    name: "factory_stage_run_image",
    arguments: { mimeType: "image/png", dataBase64: "/etc/hosts" },
  });

  // Assert
  expect(toolReply(notAnImage)).toMatchObject({ issues: [{ code: "image_signature" }] });
  expect(path.isError).toBe(true);
  expect(notBase64.isError).toBe(true);
});

it("an image Start changed to an image AgentEasel does not hold conflicts under an accepted request identity", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);
  await stageScreenshot(client, screenshots.red);
  await stageScreenshot(client, screenshots.green);
  await client.callTool({ name: "factory_start_run", arguments: imageStartArguments(fixture) });

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: {
      ...imageStartArguments(fixture),
      images: [{ sha256: sha256Hex(screenshots.blue.data), name: "blue.png" }],
    },
  });

  // Assert
  expect(result.isError).toBe(true);
  expect(toolReply(result)).toMatchObject({
    code: "conflict",
    issues: [{ code: "start_key_conflict" }],
  });
});

it("an identical image Start retried after the accepted Run's image bytes were deleted returns the same Run", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);
  await stageScreenshot(client, screenshots.red);
  await stageScreenshot(client, screenshots.green);
  const first = toolReply(
    await client.callTool({ name: "factory_start_run", arguments: imageStartArguments(fixture) }),
  );
  assert((await fixture.f.archiveRun(first.run.id)).ok);
  const deleted = await fixture.f.deleteRunImages({
    sha256: [sha256Hex(screenshots.red.data), sha256Hex(screenshots.green.data)],
  });
  assert(deleted.ok);
  expect(deleted.value.deleted).toHaveLength(2);

  // Act
  const retry = await client.callTool({
    name: "factory_start_run",
    arguments: imageStartArguments(fixture),
  });

  // Assert
  expect(retry.isError).toBe(false);
  expect(toolReply(retry).run.id).toBe(first.run.id);
});

it("a Start refused because a staged image vanished before acceptance says no Run was accepted and to stage the image again", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, {
    ...fixture.f,
    startTextRun: async () =>
      failure(
        "missing_images",
        "Some images are no longer uploaded. Upload them and retry the same Start.",
      ),
  });

  // Act
  const result = await client.callTool({
    name: "factory_start_run",
    arguments: imageStartArguments(fixture),
  });

  // Assert
  expect(result.isError).toBe(true);
  const { next } = toolReply(result);
  expect(next).toContain("No Run was accepted");
  expect(next).toContain("factory_stage_run_image");
  expect(next).not.toContain("outcome is unknown");
});

it("an image larger than the definition limit stages, while an authoring call over the definition limit is refused and saves nothing", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const client = await factoryMcpClient(c, fixture.f);
  const large = new Uint8Array(3 * 1024 * 1024);
  large.set(screenshots.red.data);

  // Act
  const staged = await client.callTool({
    name: "factory_stage_run_image",
    arguments: { mimeType: "image/png", dataBase64: base64(large) },
  });
  const flowsBefore = await fixture.f.listFlows();
  const oversized = await client.callTool({
    name: "factory_create_flow",
    arguments: { name: "x".repeat(3 * 1024 * 1024) },
  });

  // Assert
  expect(staged.isError).toBe(false);
  expect(oversized.isError).toBe(true);
  expect(toolReply(oversized)).toMatchObject({
    code: "validation",
    issues: [{ code: "request_too_large" }],
  });
  expect(await fixture.f.listFlows()).toStrictEqual(flowsBefore);
});
