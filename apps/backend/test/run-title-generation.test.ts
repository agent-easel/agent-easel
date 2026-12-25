import { savedChatModel } from "./support/chat-control.ts";
import { assert, expect, it } from "@effect/vitest";
import type { RunTitleSetting } from "@agent-easel/contracts";
import { prepared } from "./support/prepared-runner.ts";
import { remotePrepared } from "./support/remote-clients.ts";
import { imageRequest } from "./support/run-images.ts";
import {
  capabilityFromLaunchPrompt,
  cheapTitleModel,
  controlledTitleModel,
  enableRunTitles,
  enableRunTitlesWithCheapModel,
  expireAuthorizationAtStop,
  expireAuthorizationAtTitleLaunch,
  handoffFlow,
  holdTitleThreadLaunch,
  loseTitleThreadLaunchReply,
  reauthorizeDuringTitleDispatch,
  reauthorizeDuringTitleEligibility,
  resultReported,
  titleGenerationEnded,
  titleEvents,
  titleGenerationLaunched,
  titleThreadEnds,
  titleThreadLaunched,
  titleThreadLaunchRecorded,
  titleThreadReference,
  titleThreadStopRequested,
  titleThreadStops,
  withdrawTitleModelAfterStartCheck,
  workerAtWork,
  worktreeFanOutFlow,
} from "./support/scenarios.ts";

it("an automatic Run started while Generate Run titles is on records a pending generation with the captured model and a 30-second deadline", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  c.onTestFinished(holdTitleThreadLaunch(fixture.t3).release);

  // Act
  const started = await fixture.f.startRun(fixture.input);

  // Assert
  assert(started.ok);
  expect(started.value.titleGeneration).toStrictEqual({
    state: "pending",
    reason: null,
    modelLabel: "Codex · GPT 6.1 Sol",
    deadlineAt: new Date(Date.parse(started.value.startedAt) + 30_000).toISOString(),
    automaticTitle: "Improve search",
    generatedTitle: null,
    threadLink: null,
  });
  const navigation = await fixture.f.listRunNavigation();
  assert(navigation.ok);
  expect(navigation.value[0]?.titleGeneration).toStrictEqual(started.value.titleGeneration);
});

it("an automatic Run started while Generate Run titles is off records no title generation", async (c) => {
  // Arrange
  const fixture = await prepared(c);

  // Act
  const started = await fixture.f.startRun({ ...fixture.input, input: "#17", title: "#17" });

  // Assert
  assert(started.ok);
  expect(started.value.titleGeneration).toBeNull();
  expect(started.value.title).toBe("#17");
});

it("a manually titled Run records no title generation while Generate Run titles is on", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);

  // Act
  const started = await fixture.f.startRun({
    ...fixture.input,
    input: "#17",
    title: "Search ranking",
    titleProvenance: "manual",
  });

  // Assert
  assert(started.ok);
  expect(started.value.title).toBe("Search ranking");
  expect(started.value.titleGeneration).toBeNull();
});

it("a legacy Start records no title generation while Generate Run titles is on", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const { titleProvenance: _omitted, ...beforeProvenance } = fixture.input;

  // Act
  const started = await fixture.f.startRun(beforeProvenance);

  // Assert
  assert(started.ok);
  expect(started.value.titleProvenance).toBe("legacy");
  expect(started.value.titleGeneration).toBeNull();
});

it("a title model T3 Code no longer offers skips generation with a diagnostic on the setting while the Run still starts", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const withdraw = await enableRunTitlesWithCheapModel(fixture.f, fixture.t3);
  withdraw();
  const launched = fixture.t3.threads.nextLaunch();

  // Act
  const started = await fixture.f.startRun(fixture.input);

  // Assert
  assert(started.ok);
  expect(started.value.titleGeneration).toMatchObject({
    state: "skipped",
    reason: "T3 Code does not offer gpt-6.1-luna for Codex.",
    modelLabel: "Codex · gpt-6.1-luna",
  });
  expect(titleEvents(started.value)).toStrictEqual([
    { kind: "title-generation-skipped", blockId: null },
  ]);
  expect(await fixture.f.getRunTitleSetting()).toStrictEqual({
    ok: true,
    value: {
      enabled: true,
      mode: "t3",
      languageModel: null,
      model: cheapTitleModel,
      diagnostic: {
        runId: started.value.id,
        runNumber: 1,
        outcome: "skipped",
        message: "T3 Code does not offer gpt-6.1-luna for Codex.",
        recordedAt: started.value.startedAt,
      },
    },
  });
  expect((await launched).title).toBe("EASEL-1 Entry worker · Improve search");
});

it("a prompt with no meaningful text skips generation without a diagnostic", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);

  // Act
  const started = await fixture.f.startRun({ ...fixture.input, input: "...\n?!", title: "..." });

  // Assert
  assert(started.ok);
  expect(started.value.titleGeneration).toMatchObject({
    state: "skipped",
    reason: "The prompt has no text to title.",
  });
  const setting = await fixture.f.getRunTitleSetting();
  assert(setting.ok);
  expect(setting.value.diagnostic).toBeNull();
});

it("Start uses a trimmed plain prompt of 80 Unicode code points without a title model", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const withdraw = await enableRunTitlesWithCheapModel(fixture.f, fixture.t3);
  withdraw();
  const title = `Fix ${"😀".repeat(76)}`;
  const workerLaunch = fixture.t3.threads.nextLaunch();

  // Act
  const started = await fixture.f.startRun({ ...fixture.input, input: `  ${title}  ` });

  // Assert
  assert(started.ok);
  expect(started.value.title).toBe(title);
  expect(started.value.titleProvenance).toBe("generated");
  expect(started.value.titleGeneration).toMatchObject({
    state: "applied",
    modelLabel: "AgentEasel",
    reason: "AgentEasel used the concise Run prompt without a title thread.",
    generatedTitle: title,
    threadLink: null,
  });
  expect((await workerLaunch).title).toContain("Entry worker");
  expect(fixture.t3.threads.launches.size).toBe(1);
  const setting = await fixture.f.getRunTitleSetting();
  assert(setting.ok);
  expect(setting.value.diagnostic).toBeNull();
});

it("a bare GitHub issue URL is titled with its repository at Start without launching a title thread", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const url = "https://github.com/agent-easel/agent-easel/issues/663";
  const workerLaunch = fixture.t3.threads.nextLaunch();

  // Act
  const started = await fixture.f.startRun({ ...fixture.input, input: url, title: url });

  // Assert
  assert(started.ok);
  expect(started.value.title).toBe("agent-easel/agent-easel#663");
  expect(started.value.titleProvenance).toBe("generated");
  expect(started.value.titleGeneration).toMatchObject({
    state: "applied",
    automaticTitle: url,
    generatedTitle: "agent-easel/agent-easel#663",
    threadLink: null,
  });
  expect(titleEvents(started.value)).toStrictEqual([
    { kind: "title-generation-applied", blockId: null },
  ]);
  expect((await workerLaunch).title).toBe("EASEL-1 Entry worker · agent-easel/agent-easel#663");
  expect(fixture.t3.threads.launches.size).toBe(1);
});

it.for([
  {
    repository: "a/b",
    input: "Fix https://github.com/acme/_core_/issues/42 and acme/_cli_#43",
    title: "Fix acme/_core_#42 and acme/_cli_#43",
  },
  {
    repository: "a/b",
    input: "Fix https://github.com/acme/www.example/issues/42?ref=_main_",
    title: "Fix acme/www.example#42",
  },
  {
    repository: "a/b",
    input: "Fix https://github.com/acme/core/issues/42?q=*,other/repo#43",
    title: "Fix acme/core#42,other/repo#43",
  },
  {
    repository: "a/b",
    input: "Fix https://github.com/acme/core/issues/42?ref=_main_",
    title: "Fix acme/core#42",
  },
  {
    repository: "a/b",
    input: "Compare https://github.com/a/b/issues/1,https://github.com/c/d/issues/2",
    title: "Compare a/b#1,c/d#2",
  },
  {
    repository: "a/b",
    input: "https://github.com/a/b/issues/1?q=x,https://github.com/c/d/issues/2#note;#3",
    title: "a/b#1,c/d#2;a/b#3",
  },
  {
    repository: "a/b",
    input: "Compare https://github.com/a/b/issues/1#note,https://github.com/c/d/issues/2.",
    title: "Compare a/b#1,c/d#2.",
  },
  {
    repository: "a/b",
    input: "Fix (https://github.com/other/repo/issues/42), #17, #18 and x/y#19.",
    title: "Fix (other/repo#42), a/b#17, a/b#18 and x/y#19.",
  },
  {
    repository: "a/b",
    input: `Fix https://github.com/other/repo/issues/42?ref=${"x".repeat(80)} and #17`,
    title: "Fix other/repo#42 and a/b#17",
  },
])(
  "Start normalizes embedded issue references to $title",
  async ({ repository, input, title }, c) => {
    // Arrange
    const fixture = await prepared(c);
    await enableRunTitles(fixture.f);
    fixture.github.repositories.clear();
    fixture.github.nameRepository(fixture.project.workspaceRoot, repository);
    const workerLaunch = fixture.t3.threads.nextLaunch();

    // Act
    const started = await fixture.f.startRun({ ...fixture.input, input });

    // Assert
    assert(started.ok);
    expect(started.value.title).toBe(title);
    expect(started.value.titleGeneration).toMatchObject({
      state: "applied",
      modelLabel: "AgentEasel",
      threadLink: null,
    });
    expect((await workerLaunch).title).toBe(`EASEL-1 Entry worker · ${title}`);
    expect(fixture.t3.threads.launches.size).toBe(1);
  },
);

it.for([
  ["#17", "a/b", "a/b#17"],
  ["#17\n", "a/b", "a/b#17"],
  ["\tc/d#17\r\n", "a/b", "c/d#17"],
  ["\u2028https://github.com/c/d/issues/17\u2029", "a/b", "c/d#17"],
  ["c/d#17", "a/b", "c/d#17"],
  ["https://github.com/c/d/issues/17", "a/b", "c/d#17"],
  ["https://github.com/c/d/issues/17?tag=some_value_here", "a/b", "c/d#17"],
] as const)(
  "an issue-only prompt %s in Project repository %s gets title %s",
  async ([input, repository, title], c) => {
    // Arrange
    const fixture = await prepared(c);
    await enableRunTitles(fixture.f);
    fixture.github.repositories.clear();
    fixture.github.nameRepository(fixture.project.workspaceRoot, repository);

    // Act
    const started = await fixture.f.startRun({ ...fixture.input, input, title: input });

    // Assert
    assert(started.ok);
    expect(started.value.title).toBe(title);
    expect(started.value.titleGeneration).toMatchObject({ state: "applied", threadLink: null });
  },
);

it.for([
  ["#17", "GH-17"],
  ["Compare #17 and #18.", "Compare GH-17 and GH-18."],
] as const)(
  "Start normalizes %s to %s without a resolvable Project repository",
  async ([input, title], c) => {
    // Arrange
    const fixture = await prepared(c);
    await enableRunTitles(fixture.f);
    fixture.github.repositories.clear();

    // Act
    const started = await fixture.f.startRun({ ...fixture.input, input, title: input });

    // Assert
    assert(started.ok);
    expect(started.value.title).toBe(title);
    expect(started.value.titleGeneration).toMatchObject({ state: "applied", threadLink: null });
  },
);

it("Start title planning for a bare issue in a remote Project skips the host GitHub repository lookup", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const endpoint = "https://t3.example/mcp";
  assert((await fixture.f.configureConnection({ endpoint })).ok);
  const project = await fixture.f.addRepository({ path: fixture.project.workspaceRoot });
  assert(project.ok);
  expect(project.value.endpoint).toBe(endpoint);
  fixture.github.nameRepository(project.value.workspaceRoot, "host/same-path");
  fixture.github.calls.length = 0;

  // Act
  const started = await fixture.f.startRun({
    ...fixture.input,
    projectId: project.value.id,
    input: "#17",
    title: "#17",
  });

  // Assert
  assert(!started.ok);
  expect(started.error.issues).toEqual(
    expect.arrayContaining([expect.objectContaining({ code: "environment_unsupported" })]),
  );
  expect(fixture.github.calls).not.toContain("repository");
});

it.for([
  ["issue zero", "#0"],
  ["a leading zero", "#042"],
  ["beyond GitHub's issue numbers", "#2147483648"],
  [
    "a URL beyond GitHub's issue numbers",
    `https://github.com/agent-easel/agent-easel/issues/${"9".repeat(114)}`,
  ],
] as const)(
  "a bare issue reference with %s is left to the title thread instead of a derived title",
  async ([, input], c) => {
    // Arrange
    const fixture = await prepared(c);
    await enableRunTitles(fixture.f);
    c.onTestFinished(holdTitleThreadLaunch(fixture.t3).release);

    // Act
    const started = await fixture.f.startRun({ ...fixture.input, input, title: input });

    // Assert
    assert(started.ok);
    expect(started.value.title).toBe(input);
    expect(started.value.titleGeneration).toMatchObject({ state: "pending", generatedTitle: null });
  },
);

it.for([
  ["81 Unicode code points", "Fix " + "😀".repeat(77)],
  ["over 80 code points after issue normalization", "Fix " + "x".repeat(72) + " #17"],
  ["multiple lines", "Fix search\nKeep it accessible."],
  ["a trailing line separator", "Fix search\u2028"],
  ["a control character", "Fix\tsearch"],
  ["a Markdown heading", "## Fix search"],
  ["a Markdown tilde fence", "~~~typescript"],
  ["a longer Markdown tilde fence", "  ~~~~ code"],
  ["an HTML comment", "<!-- Fix search -->"],
  ["an inline HTML comment", "Fix search <!-- scope -->"],
  ["a Markdown list", "1. Fix search"],
  ["a Markdown link", "Fix [the issue](https://github.com/a/b/issues/17)"],
  ["emphasis around a reference", "Fix **acme/_core_#42**"],
  ["emphasis starting on a qualified issue", "Fix _acme/core#42 regression_"],
  ["emphasis starting on a bare issue", "Fix __#42 regression__"],
  ["emphasis around a URL query", "Fix **https://github.com/acme/core/issues/42?q=x**"],
  [
    "emphasis ending in a fragment",
    "Fix _see https://github.com/acme/core/issues/42#issuecomment-1_",
  ],
  ["emphasis ending in a short fragment", "Fix _see https://github.com/a/b/issues/1#note_"],
  ["emphasis ending in a query", "Fix __see https://github.com/a/b/issues/1?ref=_main___."],
  ["nested emphasis ending in a fragment", "Fix _**see https://github.com/a/b/issues/1#note**_"],
  [
    "emphasis across adjacent queries",
    "Fix **https://github.com/a/b/issues/1,https://github.com/c/d/issues/2?q=x**",
  ],
  [
    "emphasis across adjacent fragments",
    "**Compare https://github.com/a/b/issues/1,https://github.com/c/d/issues/2#note**",
  ],
  [
    "strikethrough across adjacent issues",
    "Fix ~~https://github.com/a/b/issues/1?q=x,https://github.com/c/d/issues/2#note~~",
  ],
  ["code around a URL fragment", "Fix `https://github.com/acme/core/issues/42#note`"],
  ["a raw www URL with a numeric fragment", "Fix www.example.org/path#42"],
  ["emphasis beside a reference", "Fix _this_ acme/www.example#42"],
  ["another URL after a query", "Fix https://github.com/a/b/issues/1?q=x,www.example.org"],
  ["an image label without other text", "[Image 1: screenshot.png]"],
  ["a raw non-GitHub URL", "https://example.com/search"],
] as const)("Start keeps model dispatch for %s", async ([, input], c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);

  // Act
  const started = await fixture.f.startRun({ ...fixture.input, input });

  // Assert
  assert(started.ok);
  await titleGenerationLaunched(fixture.world, started.value.id);
  expect(started.value.titleGeneration).toMatchObject({
    state: "pending",
    modelLabel: "Codex · GPT 6.1 Sol",
  });
});

it("a Start with an image and no words still dispatches to the title model", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const start = await imageRequest(fixture);

  // Act
  const started = await fixture.f.startRun({
    ...start,
    segments: [
      { type: "image", imageId: "red" },
      { type: "text", text: "?" },
    ],
  });

  // Assert
  assert(started.ok);
  await titleGenerationLaunched(fixture.world, started.value.id);
  expect(started.value.titleGeneration?.state).toBe("pending");
});

it("a derived issue title keeps the setting's diagnostic, because no title model ran", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const withdraw = await enableRunTitlesWithCheapModel(fixture.f, fixture.t3);
  withdraw();
  const failed = await fixture.f.startRun(fixture.input);
  assert(failed.ok);

  // Act
  const started = await fixture.f.startRun({
    ...fixture.input,
    requestId: "start-issue-42",
    input: "#42",
    title: "#42",
  });

  // Assert
  assert(started.ok);
  expect(started.value.titleGeneration?.state).toBe("applied");
  const setting = await fixture.f.getRunTitleSetting();
  assert(setting.ok);
  expect(setting.value.diagnostic).toMatchObject({
    runId: failed.value.id,
    outcome: "skipped",
    message: "T3 Code does not offer gpt-6.1-luna for Codex.",
  });
});

it("a replayed Start keeps its pending generation and decides nothing again after the title model is withdrawn", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const withdraw = await enableRunTitlesWithCheapModel(fixture.f, fixture.t3);
  const first = await fixture.f.startRun(fixture.input);
  assert(first.ok);
  await titleGenerationLaunched(fixture.world, first.value.id);
  const launched = await fixture.f.getRun(first.value.id);
  assert(launched.ok);
  withdraw();

  // Act
  const replayed = await fixture.f.startRun(fixture.input);

  // Assert
  assert(replayed.ok);
  expect(replayed.value.id).toBe(first.value.id);
  expect(replayed.value.titleProvenance).toBe("automatic");
  expect(replayed.value.titleGeneration).toStrictEqual(launched.value.titleGeneration);
  expect(replayed.value.titleGeneration?.state).toBe("pending");
  expect(fixture.t3.threads.launches.size).toBe(2);
  const setting = await fixture.f.getRunTitleSetting();
  assert(setting.ok);
  expect(setting.value.diagnostic).toBeNull();
});

it("enabling Generate Run titles with a model T3 Code does not offer is rejected and leaves the setting off", async (c) => {
  // Arrange
  const fixture = await prepared(c);

  // Act
  const result = await fixture.f.updateRunTitleSetting({ enabled: true, model: cheapTitleModel });

  // Assert
  assert(!result.ok);
  expect(result.error.issues[0]).toMatchObject({
    code: "model_unavailable",
    path: "model.modelId",
  });
  expect(await fixture.f.getRunTitleSetting()).toStrictEqual({
    ok: true,
    value: { mode: "t3", languageModel: null, enabled: false, model: null, diagnostic: null },
  });
});

it("enabling Generate Run titles with a provider instance T3 Code does not offer is rejected", async (c) => {
  // Arrange
  const fixture = await prepared(c);

  // Act
  const result = await fixture.f.updateRunTitleSetting({
    enabled: true,
    model: { ...controlledTitleModel, providerInstanceId: "claude-main" },
  });

  // Assert
  assert(!result.ok);
  expect(result.error.issues[0]).toMatchObject({
    code: "provider_unavailable",
    path: "model.providerInstanceId",
  });
});

it("an approved client changes Generate Run titles on the host", async (c) => {
  // Arrange
  const { server, laptop } = await remotePrepared(c);

  // Act
  const reply = await laptop.send<RunTitleSetting>("PUT", "/api/settings/run-titles", {
    enabled: true,
    model: controlledTitleModel,
  });

  // Assert
  assert(reply.body.ok, JSON.stringify(reply.body));
  expect(await server.factory.getRunTitleSetting()).toStrictEqual({
    ok: true,
    value: {
      mode: "t3",
      languageModel: null,
      enabled: true,
      model: controlledTitleModel,
      diagnostic: null,
    },
  });
});

it("an approved client reads Generate Run titles with its latest diagnostic", async (c) => {
  // Arrange
  const { server, laptop, t3, input } = await remotePrepared(c);
  const withdraw = await enableRunTitlesWithCheapModel(server.factory, t3);
  withdraw();
  const started = await server.factory.startRun(input);
  assert(started.ok);

  // Act
  const reply = await laptop.send<RunTitleSetting>("GET", "/api/settings/run-titles");

  // Assert
  assert(reply.body.ok);
  expect(reply.body.value).toStrictEqual({
    enabled: true,
    mode: "t3",
    languageModel: null,
    model: cheapTitleModel,
    diagnostic: {
      runId: started.value.id,
      runNumber: 1,
      outcome: "skipped",
      message: "T3 Code does not offer gpt-6.1-luna for Codex.",
      recordedAt: started.value.startedAt,
    },
  });
});

it("a pending generation launches one top-level title thread in the Project checkout of a worktree Run with the captured model", async (c) => {
  // Arrange
  const fixture = await prepared(c, worktreeFanOutFlow);
  await enableRunTitles(fixture.f);

  // Act
  const started = await fixture.f.startRun(fixture.input);

  // Assert
  assert(started.ok);
  const launch = await titleGenerationLaunched(fixture.world, started.value.id);
  expect(launch).toStrictEqual({
    environmentId: fixture.t3.connection.environmentId,
    projectId: fixture.project.projectId,
    clientRequestId: `factory-title:${started.value.id}`,
    title: `AgentEasel title · EASEL-1 · ${started.value.id}`,
    workspaceStrategy: { type: "root" },
    interactionMode: "default",
    modelSelection: {
      instanceId: "codex-main",
      model: "gpt-6.1-sol",
      options: { reasoning: "low" },
    },
    message: expect.stringContaining("Improve search\nKeep it accessible."),
  });
  expect(launch.message).toContain("at most 120");
  expect(launch.message).toMatch(
    /factory_set_run_title with these JSON arguments \(both strings\)[^\n]*\n\{"titleGenerationId":"[^"]+","title":"Your Run title"\}\n/,
  );
  expect(launch.message).toContain("Write GitHub issues as owner/repo#N or GH-N, never bare #N.");
  expect(launch.message).toContain(
    "When the prompt has no natural-language text, such as only a URL, issue reference or identifier, write the title in English.",
  );
});

it("the title capability reaches only the title thread's prompt, never a Run read, the thread's T3 Code title or its request key", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const started = await fixture.f.startRun(fixture.input);
  assert(started.ok);
  const launch = await titleGenerationLaunched(fixture.world, started.value.id);
  const capability = capabilityFromLaunchPrompt(launch);
  const applied = await fixture.f.runtime.title({
    arguments: { titleGenerationId: capability, title: "Search ranking" },
  });
  expect(applied.code).toBe("TITLE_APPLIED");

  // Act
  const run = await fixture.f.getRun(started.value.id);
  const navigation = await fixture.f.listRunNavigation();

  // Assert
  assert(run.ok);
  expect(titleEvents(run.value)).toStrictEqual([
    { kind: "title-generation-started", blockId: null },
    { kind: "title-generation-applied", blockId: null },
  ]);
  expect(JSON.stringify([started, run, navigation])).not.toContain(capability);
  expect(launch.title).not.toContain(capability);
  expect(launch.clientRequestId).not.toContain(capability);
});

it("a title thread's prompt carries image labels as text and its launch attaches no image", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const start = await imageRequest(fixture);

  // Act
  const started = await fixture.f.startRun(start);

  // Assert
  assert(started.ok);
  const launch = await titleGenerationLaunched(fixture.world, started.value.id);
  expect(launch.message).toContain(
    "<run-prompt>\nFix the header shown in [Image 1: screenshot.png].\nKeep the footer.\n</run-prompt>",
  );
  expect(launch.attachments).toBeUndefined();
});

it("the Flow's worker launches while the title thread's launch is still unanswered", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  c.onTestFinished(holdTitleThreadLaunch(fixture.t3).release);
  const workerLaunch = fixture.t3.threads.nextLaunch();

  // Act
  const started = await fixture.f.startRun(fixture.input);

  // Assert
  assert(started.ok);
  expect((await workerLaunch).title).toBe("EASEL-1 Entry worker · Improve search");
  const run = await fixture.f.getRun(started.value.id);
  assert(run.ok);
  expect(run.value.titleGeneration).toMatchObject({ state: "pending", threadLink: null });
});

it("a worker at its first handoff launches with the generated title applied after Start", async (c) => {
  // Arrange
  const { f, t3, input, world } = await prepared(c, handoffFlow);
  await enableRunTitles(f);
  const entry = await workerAtWork(world, input);
  const launch = await titleGenerationLaunched(world, entry.runId);
  const applied = await f.runtime.title({
    arguments: { titleGenerationId: capabilityFromLaunchPrompt(launch), title: "Search ranking" },
  });
  assert(applied.code === "TITLE_APPLIED");
  await resultReported(world, entry);

  // Act
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect([...t3.threads.launches.values()].map(({ payload }) => payload.title)).toEqual(
    expect.arrayContaining([
      "EASEL-1 Entry worker · Improve search",
      "EASEL-1 Parallel work · Search ranking",
      `AgentEasel title · EASEL-1 · ${entry.runId}`,
    ]),
  );
});

it("a title model T3 Code withdrew after Start is skipped just before dispatch with a diagnostic and launches no title thread", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const withdraw = await enableRunTitlesWithCheapModel(fixture.f, fixture.t3);
  withdrawTitleModelAfterStartCheck(fixture.t3, withdraw);

  // Act
  const started = await fixture.f.startRun(fixture.input);

  // Assert
  assert(started.ok);
  expect(started.value.titleGeneration?.state).toBe("pending");
  const run = await titleGenerationEnded(fixture.world, started.value.id);
  expect(run.titleGeneration).toMatchObject({
    state: "skipped",
    reason: "T3 Code does not offer gpt-6.1-luna for Codex.",
    threadLink: null,
  });
  const setting = await fixture.f.getRunTitleSetting();
  assert(setting.ok);
  expect(setting.value.diagnostic).toMatchObject({
    runId: started.value.id,
    outcome: "skipped",
    message: "T3 Code does not offer gpt-6.1-luna for Codex.",
  });
  expect(
    [...fixture.t3.threads.launches.values()].map((launch) => launch.payload.title),
  ).toStrictEqual(["EASEL-1 Entry worker · Improve search"]);
});

it("a title thread launch T3 Code rejects records the generation failed with a diagnostic on the setting and keeps the automatic title", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  fixture.t3.threads.rejectLaunch = true;

  // Act
  const started = await fixture.f.startRun(fixture.input);

  // Assert
  assert(started.ok);
  await titleThreadLaunchRecorded(fixture.t3);
  const run = await titleGenerationEnded(fixture.world, started.value.id);
  expect(run.titleGeneration).toMatchObject({
    state: "failed",
    reason: "T3 Code rejected the title thread launch.",
  });
  expect(run.title).toBe("Improve search");
  expect(run.titleProvenance).toBe("automatic");
  expect(run.attention).toStrictEqual([]);
  const setting = await fixture.f.getRunTitleSetting();
  assert(setting.ok);
  expect(setting.value.diagnostic).toMatchObject({
    runId: started.value.id,
    outcome: "failed",
    message: "T3 Code rejected the title thread launch.",
  });
});

it("a Rename while the title is pending drops the generation even when it keeps the automatic title", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const started = await fixture.f.startRun(fixture.input);
  assert(started.ok);

  // Act
  const renamed = await fixture.f.renameRun(started.value.id, { title: "Improve search" });

  // Assert
  assert(renamed.ok);
  expect(renamed.value.title).toBe("Improve search");
  expect(renamed.value.titleProvenance).toBe("manual");
  expect(renamed.value.titleGeneration).toMatchObject({
    state: "dropped",
    reason: "The Run was renamed before a generated title arrived.",
  });
});

it("a Run whose title is still pending settles once its worker finished, with no attention and its title thread untouched", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const worker = await workerAtWork(fixture.world, fixture.input);
  await titleGenerationLaunched(fixture.world, worker.runId);
  await resultReported(fixture.world, worker);

  // Act
  await fixture.f.reconcileRuns();

  // Assert
  const run = await fixture.f.getRun(worker.runId);
  assert(run.ok);
  expect(run.value.lifecycle).toBe("settled");
  expect(run.value.titleGeneration?.state).toBe("pending");
  expect(run.value.attention).toStrictEqual([]);
  expect(fixture.t3.threads.settlements).toStrictEqual([{ threadId: worker.threadId }]);
  expect(fixture.t3.threads.threadStops).toStrictEqual([]);
  expect(await fixture.f.listAttention()).toStrictEqual({ ok: true, value: [] });
});

it("turning Generate Run titles off leaves a pending generation to finish with its captured model", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  c.onTestFinished(holdTitleThreadLaunch(fixture.t3).release);
  const started = await fixture.f.startRun(fixture.input);
  assert(started.ok);

  // Act
  const disabled = await fixture.f.updateRunTitleSetting({ enabled: false, model: null });

  // Assert
  assert(disabled.ok);
  const run = await fixture.f.getRun(started.value.id);
  assert(run.ok);
  expect(run.value.titleGeneration).toMatchObject({
    state: "pending",
    modelLabel: "Codex · GPT 6.1 Sol",
  });
});

it("Archive cancels a pending title generation in its transaction without a diagnostic and requests one Stop of the title thread", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const thread = await titleThreadLaunched(fixture.world, fixture.input);
  const stopped = titleThreadStopRequested(fixture.t3);

  // Act
  const archived = await fixture.f.archiveRun(thread.runId);

  // Assert
  assert(archived.ok);
  expect(archived.value.title).toBe("Improve search");
  expect(archived.value.titleGeneration).toMatchObject({
    state: "cancelled",
    reason: "The Run was archived before a generated title arrived.",
  });
  expect(titleEvents(archived.value)).toStrictEqual([
    { kind: "title-generation-started", blockId: null },
    { kind: "title-generation-cancelled", blockId: null },
  ]);
  const setting = await fixture.f.getRunTitleSetting();
  assert(setting.ok);
  expect(setting.value.diagnostic).toBeNull();
  expect(await stopped).toStrictEqual({
    threadId: titleThreadReference(fixture.t3).threadId,
    clientRequestId: expect.any(String),
  });
});

it("confirmed manual settlement cancels a pending title generation as it closes the gate and requests one Stop of the title thread", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const thread = await titleThreadLaunched(fixture.world, fixture.input);
  const stopped = titleThreadStopRequested(fixture.t3);

  // Act
  const settling = await fixture.f.settleRun(thread.runId, { stopWorkers: true });

  // Assert
  assert(settling.ok);
  expect(settling.value.run.titleGeneration).toMatchObject({
    state: "cancelled",
    reason: "The Run was settled manually before a generated title arrived.",
  });
  expect((await stopped).threadId).toBe(titleThreadReference(fixture.t3).threadId);
});

it("a restart after a lost title thread launch reply binds the launched thread by its provenance, groups and compacts it without launching another", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  fixture.t3.contract.support.threadGroups = true;
  await enableRunTitles(fixture.f);
  loseTitleThreadLaunchReply(fixture.t3);
  const started = await fixture.f.startRun(fixture.input);
  assert(started.ok);
  await titleThreadLaunchRecorded(fixture.t3);
  await fixture.f.close();

  // Act
  const restored = await fixture.h.open({ t3: fixture.t3, connectionRetryMs: 60_000 });

  // Assert
  const run = await restored.getRun(started.value.id);
  assert(run.ok);
  expect(run.value.titleGeneration).toMatchObject({
    state: "pending",
    threadLink: expect.stringContaining(titleThreadReference(fixture.t3).threadId),
  });
  const { threadId } = titleThreadReference(fixture.t3);
  await expect
    .poll(() => fixture.t3.threads.groups.get(threadId))
    .toEqual({ id: started.value.id, name: "EASEL-1 · Improve search" });
  await expect
    .poll(() => fixture.t3.threads.threadTitle(threadId))
    .toBe("AgentEasel title · EASEL-1");
  expect(fixture.t3.threads.launchCalls).toBe(2);
});

it("a title applied while its launch reply is lost still gets its title thread bound by provenance, linked and stopped", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  loseTitleThreadLaunchReply(fixture.t3);
  const started = await fixture.f.startRun(fixture.input);
  assert(started.ok);
  const launch = await titleThreadLaunchRecorded(fixture.t3);
  const applied = await fixture.f.runtime.title({
    arguments: { titleGenerationId: capabilityFromLaunchPrompt(launch), title: "Search ranking" },
  });
  expect(applied.code).toBe("TITLE_APPLIED");

  // Act
  await fixture.f.reconcileRuns();

  // Assert
  const { threadId } = titleThreadReference(fixture.t3);
  const run = await fixture.f.getRun(started.value.id);
  assert(run.ok);
  expect(run.value.titleGeneration).toMatchObject({
    state: "applied",
    threadLink: expect.stringContaining(threadId),
  });
  expect(titleThreadStops(fixture.t3)).toStrictEqual([
    { threadId, clientRequestId: expect.any(String) },
  ]);
  expect(fixture.t3.threads.launchCalls).toBe(2);
});

it("Archive while a title launch reply is lost still recovers the title thread and stops it", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  loseTitleThreadLaunchReply(fixture.t3);
  const started = await fixture.f.startRun(fixture.input);
  assert(started.ok);
  await titleThreadLaunchRecorded(fixture.t3);
  const stopped = titleThreadStopRequested(fixture.t3);

  // Act
  const archived = await fixture.f.archiveRun(started.value.id);

  // Assert
  assert(archived.ok);
  expect(archived.value.titleGeneration?.state).toBe("cancelled");
  const { threadId } = titleThreadReference(fixture.t3);
  expect((await stopped).threadId).toBe(threadId);
  const run = await fixture.f.getRun(started.value.id);
  assert(run.ok);
  expect(run.value.titleGeneration?.threadLink).toContain(threadId);
  expect(fixture.t3.threads.launchCalls).toBe(2);
});

it("a restart before the deadline recovers and stops the title thread of a generation renamed while its launch reply was lost", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  loseTitleThreadLaunchReply(fixture.t3);
  const started = await fixture.f.startRun(fixture.input);
  assert(started.ok);
  await titleThreadLaunchRecorded(fixture.t3);
  const renamed = await fixture.f.renameRun(started.value.id, { title: "Search ranking" });
  assert(renamed.ok);
  await fixture.f.close();

  // Act
  const restored = await fixture.h.open({ t3: fixture.t3, connectionRetryMs: 60_000 });
  c.onTestFinished(() => restored.close());

  // Assert
  const { threadId } = titleThreadReference(fixture.t3);
  const run = await restored.getRun(started.value.id);
  assert(run.ok);
  expect(run.value.titleGeneration).toMatchObject({
    state: "dropped",
    threadLink: expect.stringContaining(threadId),
  });
  expect(titleThreadStops(fixture.t3)).toStrictEqual([
    { threadId, clientRequestId: expect.any(String) },
  ]);
  expect(fixture.t3.threads.launchCalls).toBe(2);
});

it("a title launch uses the replacement T3 Code grant and is recorded once across a restart", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const reauthorized = reauthorizeDuringTitleDispatch(fixture.t3);
  const started = await fixture.f.startRun(fixture.input);
  assert(started.ok);
  await reauthorized;
  await fixture.f.close();

  // Act
  const restored = await fixture.h.open({ t3: fixture.t3, connectionRetryMs: 60_000 });
  c.onTestFinished(() => restored.close());

  // Assert
  const run = await restored.getRun(started.value.id);
  assert(run.ok);
  expect(run.value.titleGeneration).toMatchObject({
    state: "pending",
    threadLink: expect.any(String),
  });
  expect(titleEvents(run.value)).toHaveLength(1);
  expect(
    [...fixture.t3.threads.launches.values()].filter((launch) =>
      launch.payload.title.startsWith("AgentEasel title · "),
    ),
  ).toHaveLength(1);
});

it("a title launch rejected for expired authorization can be sent after reauthorization", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const rejected = expireAuthorizationAtTitleLaunch(fixture.t3);
  const started = await fixture.f.startRun(fixture.input);
  assert(started.ok);
  const requestKey = await rejected;
  assert((await fixture.f.reconcileRuns()).ok);

  // Act
  fixture.t3.connection.approve("replacement-grant");
  const launch = await titleGenerationLaunched(fixture.world, started.value.id);

  // Assert
  expect(launch.clientRequestId).toBe(requestKey);
  const run = await fixture.f.getRun(started.value.id);
  assert(run.ok);
  expect(titleEvents(run.value)).toHaveLength(1);
});

it("a title launch checks eligibility again when the grant changes during its first check", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const reauthorized = reauthorizeDuringTitleEligibility(fixture.t3, fixture.f);

  // Act
  const started = await fixture.f.startRun(fixture.input);
  await reauthorized;
  await fixture.f.close();

  // Assert
  assert(started.ok);
  expect(
    [...fixture.t3.threads.launches.values()].filter((launch) =>
      launch.payload.title.startsWith("AgentEasel title · "),
    ),
  ).toStrictEqual([]);
  const restored = await fixture.h.open({ t3: fixture.t3, connectionRetryMs: 60_000 });
  c.onTestFinished(() => restored.close());
  const launch = await titleGenerationLaunched(
    { ...fixture.world, factory: restored },
    started.value.id,
  );
  expect(launch.clientRequestId).toBe(`factory-title:${started.value.id}`);
});

it("a title thread that finishes without a valid title records failed quietly with a diagnostic on the setting, keeps the automatic title and settles the thread", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const thread = await titleThreadLaunched(fixture.world, fixture.input);
  await titleThreadEnds(fixture.t3);

  // Act
  await fixture.f.reconcileRuns();

  // Assert
  const run = await fixture.f.getRun(thread.runId);
  assert(run.ok);
  expect(run.value.titleGeneration).toMatchObject({
    state: "failed",
    reason: "The title thread finished without submitting a valid title.",
  });
  expect(titleEvents(run.value)).toStrictEqual([
    { kind: "title-generation-started", blockId: null },
    { kind: "title-generation-failed", blockId: null },
  ]);
  expect(run.value.title).toBe("Improve search");
  expect(run.value.titleProvenance).toBe("automatic");
  expect(run.value.attention).toStrictEqual([]);
  expect(await fixture.f.listAttention()).toStrictEqual({ ok: true, value: [] });
  const setting = await fixture.f.getRunTitleSetting();
  assert(setting.ok);
  expect(setting.value.diagnostic).toMatchObject({
    runId: thread.runId,
    outcome: "failed",
    message: "The title thread finished without submitting a valid title.",
  });
  expect(fixture.t3.threads.settlements).toStrictEqual([
    { threadId: titleThreadReference(fixture.t3).threadId },
  ]);
  expect(titleThreadStops(fixture.t3)).toStrictEqual([]);
});

it("after a title is applied, AgentEasel requests one keyed Stop of the title thread that may still be running", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const thread = await titleThreadLaunched(fixture.world, fixture.input);
  const applied = await fixture.f.runtime.title({
    arguments: { titleGenerationId: thread.titleGenerationId, title: "Search ranking" },
  });
  expect(applied.code).toBe("TITLE_APPLIED");

  // Act
  await fixture.f.reconcileRuns();

  // Assert
  expect(titleThreadStops(fixture.t3)).toStrictEqual([
    { threadId: titleThreadReference(fixture.t3).threadId, clientRequestId: expect.any(String) },
  ]);
  expect(fixture.t3.threads.settlements).toStrictEqual([]);
});

it("a title thread Stop rejected for expired authorization is sent with its key after reauthorization", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const thread = await titleThreadLaunched(fixture.world, fixture.input);
  const rejected = expireAuthorizationAtStop(fixture.t3);
  const applied = await fixture.f.runtime.title({
    arguments: { titleGenerationId: thread.titleGenerationId, title: "Search ranking" },
  });
  expect(applied.code).toBe("TITLE_APPLIED");
  await fixture.f.reconcileRuns();
  const rejectedKey = await rejected;

  // Act
  fixture.t3.connection.approve("replacement-grant");
  await fixture.f.reconcileRuns();

  // Assert
  expect(titleThreadStops(fixture.t3)).toStrictEqual([
    { threadId: titleThreadReference(fixture.t3).threadId, clientRequestId: rejectedKey },
  ]);
});

it("a title thread Stop requested before a restart is not requested again after it", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  await enableRunTitles(fixture.f);
  const thread = await titleThreadLaunched(fixture.world, fixture.input);
  const applied = await fixture.f.runtime.title({
    arguments: { titleGenerationId: thread.titleGenerationId, title: "Search ranking" },
  });
  expect(applied.code).toBe("TITLE_APPLIED");
  await fixture.f.reconcileRuns();
  await fixture.f.close();

  // Act
  const restored = await fixture.h.open({ t3: fixture.t3, connectionRetryMs: 60_000 });
  c.onTestFinished(() => restored.close());

  // Assert
  expect(titleThreadStops(fixture.t3)).toStrictEqual([
    { threadId: titleThreadReference(fixture.t3).threadId, clientRequestId: expect.any(String) },
  ]);
});

it("approved devices receive only the shared model name and the retained T3 choice", async (c) => {
  // Arrange
  const { server, laptop } = await remotePrepared(c);
  await enableRunTitles(server.factory);
  await savedChatModel(server.factory, {
    model: "tiny",
    key: { kind: "replace", value: "private-fixture-key" },
  });
  assert(
    (await server.factory.updateRunTitleSetting({ enabled: true, mode: "direct", model: null })).ok,
  );

  // Act
  const reply = await laptop.send<RunTitleSetting>("GET", "/api/settings/run-titles");

  // Assert
  assert(reply.body.ok);
  expect(reply.body.value).toStrictEqual({
    enabled: true,
    mode: "direct",
    model: controlledTitleModel,
    languageModel: "tiny",
    diagnostic: null,
  });
});
