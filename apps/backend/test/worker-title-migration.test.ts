import { assert, expect, it, type TestContext } from "@effect/vitest";
import { factoryHarness } from "./support/factory.ts";
import { loadMigrationData, restoreCapturedAdapter } from "./support/migration-data.ts";
import { shiftedClock } from "./support/seed-clock.ts";

it("upgrade recovers the saved legacy launch and preserves the bound legacy title until Rename", async (c) => {
  // Arrange
  const h = await factoryHarness(c);
  const capture = await loadMigrationData<{
    boundId: string;
    lostId: string;
    t3: Record<string, unknown>;
  }>(h.databasePath, "worker-title-upgrade-data.json");
  const t3 = await restoreCapturedAdapter(capture.t3, h.processHome);
  const recovered = t3.threads.nextRename();

  // Act
  const factory = await h.open({ t3 });

  // Assert
  expect(await recovered).toMatchObject({
    threadId: "thread-2",
    title: "EASEL-2 Entry worker · Improve search",
  });
  expect(await factory.getRun(capture.lostId)).toMatchObject({
    ok: true,
    value: { blocks: [{ threadId: "thread-2" }] },
  });
  await factory.awaitWorkerTitles();
  expect(t3.threads.launchCalls).toBe(0);
  expect(t3.threads.renames).toHaveLength(1);
  expect(t3.threads.threadTitle("thread-1")).toBe("Factory #1 · 1 Entry worker");
});

it("Rename updates a bound worker after upgrade from the released database", async (c) => {
  // Arrange
  const h = await factoryHarness(c);
  const capture = await loadMigrationData<{
    boundId: string;
    lostId: string;
    t3: Record<string, unknown>;
  }>(h.databasePath, "worker-title-upgrade-data.json");
  const t3 = await restoreCapturedAdapter(capture.t3, h.processHome);
  const recovered = t3.threads.nextRename();

  const factory = await h.open({ t3 });
  await recovered;
  const renamed = t3.threads.nextRename();

  // Act
  assert((await factory.renameRun(capture.boundId, { title: "Ship" })).ok);

  // Assert
  expect(await renamed).toMatchObject({
    threadId: "thread-1",
    title: "EASEL-1 Entry worker · Ship",
  });
});

it("upgrade renames an unbound F-number launch on recovery but leaves title-synced workers unchanged", async (c) => {
  // Arrange
  const h = await factoryHarness(c);
  const capture = await loadMigrationData<{
    uncertainId: string;
    t3: Record<string, unknown>;
  }>(h.databasePath, "run-scope-baseline-upgrade-data.json");
  const t3 = await restoreCapturedAdapter(capture.t3, h.processHome);
  const recovered = t3.threads.nextRename();

  // Act
  const factory = await h.open({ t3 });

  // Assert
  expect(await recovered).toMatchObject({
    threadId: "thread-4",
    title: "EASEL-2 Unique recovery worker · Recover this Run",
  });
  expect(await factory.getRun(capture.uncertainId)).toMatchObject({
    ok: true,
    value: { blocks: [{ threadId: "thread-4" }] },
  });
  await factory.awaitWorkerTitles();
  expect(t3.threads.launchCalls).toBe(0);
  expect(t3.threads.renames).toHaveLength(1);
  expect(t3.threads.threadTitle("thread-1")).toBe("F#1 Entry worker · Parallel review");
  expect(t3.threads.threadTitle("thread-2")).toBe("F#1 Second entry · Parallel review");
  expect(t3.threads.threadTitle("thread-3")).toBe("F#1 Follow-up · Parallel review");
});

it("upgrade retries a saved pending worker rename with its request id and gives the next title its own", async (c) => {
  // Arrange
  const h = await factoryHarness(c);
  const capture = await loadMigrationData<{
    runId: string;
    threadId: string;
    sent: { threadId: string; title: string; clientRequestId: string };
    t3: Record<string, unknown>;
  }>(h.databasePath, "worker-title-revision-upgrade-data.json");
  const t3 = await restoreCapturedAdapter(capture.t3, h.processHome);
  const retried = t3.threads.nextRename();
  const factory = await h.open({ t3 });
  expect(await retried).toStrictEqual(capture.sent);
  await factory.awaitWorkerTitles();
  const renamed = t3.threads.nextRename();

  // Act
  assert((await factory.renameRun(capture.runId, { title: "After upgrade" })).ok);

  // Assert
  const next = await renamed;
  expect(next).toMatchObject({
    threadId: capture.threadId,
    title: "EASEL-1 Entry worker · After upgrade",
  });
  expect(next.clientRequestId).not.toBe(capture.sent.clientRequestId);
  await factory.awaitWorkerTitles();
  expect(t3.threads.renames).toStrictEqual([capture.sent, next]);
  expect(t3.threads.threadTitle(capture.threadId)).toBe("EASEL-1 Entry worker · After upgrade");
});

it("upgrade groups a launch sent before compact titles but keeps its full title through Rename", async (c) => {
  // Arrange
  const h = await factoryHarness(c);
  const capture = await loadMigrationData<{
    lostId: string;
    t3: Record<string, unknown>;
  }>(h.databasePath, "worker-title-upgrade-data.json");
  const t3 = await restoreCapturedAdapter(capture.t3, h.processHome);
  t3.contract.support.threadGroups = true;
  const recovered = t3.threads.nextRename();
  const factory = await h.open({ t3 });
  await recovered;
  await expect.poll(() => t3.threads.groups.get("thread-2")?.id).toBe(capture.lostId);
  await factory.awaitWorkerTitles();
  const renamed = t3.threads.nextRename();

  // Act
  assert((await factory.renameRun(capture.lostId, { title: "Ship" })).ok);

  // Assert
  expect(await renamed).toMatchObject({
    threadId: "thread-2",
    title: "EASEL-2 Entry worker · Ship",
  });
  await expect.poll(() => t3.threads.groups.get("thread-2")?.name).toBe("EASEL-2 · Ship");
  await factory.awaitWorkerTitles();
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    "EASEL-2 Entry worker · Improve search",
    "EASEL-2 Entry worker · Ship",
  ]);
  expect(t3.threads.launchCalls).toBe(0);
});

it("a launch still pending at upgrade is sent with its full title and compacted in its Run group, beside a Worker bound before that keeps its title", async (c) => {
  // Arrange
  const h = await factoryHarness(c);
  const capture = await loadMigrationData<{
    runId: string;
    t3: Record<string, unknown>;
  }>(h.databasePath, "compact-title-pending-launch-upgrade-data.json");
  const t3 = await restoreCapturedAdapter(capture.t3, h.processHome);
  t3.contract.support.threadGroups = true;
  const launched = t3.threads.nextLaunch();
  const factory = await h.open({ t3 });
  expect(await launched).toMatchObject({ title: "EASEL-1 Parallel work · Improve search" });
  await expect.poll(() => t3.threads.threadTitle("thread-2")).toBe("Parallel work · EASEL-1");
  await factory.awaitWorkerTitles();

  // Act
  assert((await factory.renameRun(capture.runId, { title: "Ship" })).ok);

  // Assert
  await expect.poll(() => t3.threads.threadTitle("thread-1")).toBe("EASEL-1 Entry worker · Ship");
  await expect
    .poll(() => [t3.threads.groups.get("thread-1"), t3.threads.groups.get("thread-2")])
    .toEqual([
      { id: capture.runId, name: "EASEL-1 · Ship" },
      { id: capture.runId, name: "EASEL-1 · Ship" },
    ]);
  await factory.awaitWorkerTitles();
  expect(t3.threads.threadTitle("thread-2")).toBe("Parallel work · EASEL-1");
  expect(t3.threads.renames.map((rename) => [rename.threadId, rename.title])).toEqual([
    ["thread-2", "Parallel work · EASEL-1"],
    ["thread-1", "EASEL-1 Entry worker · Ship"],
  ]);
  expect(t3.threads.launchCalls).toBe(1);
});

async function upgradedTitleThreads(c: TestContext) {
  const h = await factoryHarness(c);
  const capture = await loadMigrationData<{
    capturedAt: string;
    boundRunId: string;
    lostRunId: string;
    input: {
      requestId: string;
      projectId: string;
      flowId: string;
      input: string;
      title: string;
      titleProvenance: "automatic";
      createdAt: string;
    };
    t3: Record<string, unknown>;
  }>(h.databasePath, "title-thread-legacy-upgrade-data.json");
  const t3 = await restoreCapturedAdapter(capture.t3, h.processHome);
  t3.contract.support.threadGroups = true;
  const sinceCapture = Date.parse(capture.capturedAt) - Date.now();
  const factory = await h.open({ t3, clock: shiftedClock(() => sinceCapture) });
  const launchOf = (title: (runId: string) => string, runId: string) =>
    [...t3.threads.launches.values()].find((launch) => launch.payload.title === title(runId));
  const titleThreadOf = (runId: string) =>
    launchOf((id) => `AgentEasel title · EASEL-${id === capture.boundRunId ? 1 : 2} · ${id}`, runId)
      ?.reference.threadId;
  const groupHeaders = (runId: string) =>
    [...t3.threads.groups.values()]
      .filter((group) => group.id === runId)
      .map((group) => group.name);
  const boundThreadLink = async (runId: string) => {
    const run = await factory.getRun(runId);
    assert(run.ok);
    return run.value.titleGeneration?.threadLink;
  };
  return { factory, t3, capture, titleThreadOf, groupHeaders, boundThreadLink };
}

it("upgrade leaves a title thread bound before it legacy, ungrouped and unrenamed through a Run rename, while its Worker's group header follows", async (c) => {
  // Arrange
  const { factory, t3, capture, titleThreadOf, groupHeaders } = await upgradedTitleThreads(c);
  const threadId = titleThreadOf(capture.boundRunId)!;
  expect(groupHeaders(capture.boundRunId)).toEqual(["EASEL-1 · Improve search"]);

  // Act
  assert((await factory.renameRun(capture.boundRunId, { title: "Renamed after upgrade" })).ok);

  // Assert
  await expect
    .poll(() => groupHeaders(capture.boundRunId))
    .toEqual(["EASEL-1 · Renamed after upgrade"]);
  await factory.awaitWorkerTitles();
  expect(t3.threads.groups.has(threadId)).toBe(false);
  expect(t3.threads.threadTitle(threadId)).toBe(
    `AgentEasel title · EASEL-1 · ${capture.boundRunId}`,
  );
  expect(t3.threads.renames.filter((rename) => rename.threadId === threadId)).toEqual([]);
  expect(t3.threads.launchCalls).toBe(0);
});

it("upgrade recovers a title launch sent before it by its provenance, without another launch, and leaves that thread legacy", async (c) => {
  // Arrange
  const { factory, t3, capture, titleThreadOf, groupHeaders, boundThreadLink } =
    await upgradedTitleThreads(c);
  const threadId = titleThreadOf(capture.lostRunId)!;

  // Act
  await expect.poll(() => boundThreadLink(capture.lostRunId)).toContain(threadId);
  assert((await factory.renameRun(capture.lostRunId, { title: "Renamed after upgrade" })).ok);

  // Assert
  await expect
    .poll(() => groupHeaders(capture.lostRunId))
    .toEqual(["EASEL-2 · Renamed after upgrade"]);
  await factory.awaitWorkerTitles();
  expect(t3.threads.groups.has(threadId)).toBe(false);
  expect(t3.threads.threadTitle(threadId)).toBe(
    `AgentEasel title · EASEL-2 · ${capture.lostRunId}`,
  );
  expect(t3.threads.renames.filter((rename) => rename.threadId === threadId)).toEqual([]);
  expect(t3.threads.launchCalls).toBe(0);
});

it("a Run started after the upgrade has its title thread grouped and compacted, beside legacy ones that stay as they were", async (c) => {
  // Arrange
  const { factory, t3, capture, titleThreadOf } = await upgradedTitleThreads(c);
  const legacy = [capture.boundRunId, capture.lostRunId].map(titleThreadOf);
  const targets = await factory.getReportingInstallations();
  assert(targets.ok);
  assert((await factory.installReporting({ targetId: targets.value[0]!.id })).ok);

  // Act
  const started = await factory.startRun({ ...capture.input, requestId: "start-after-upgrade" });
  assert(started.ok);

  // Assert
  const launched = () =>
    [...t3.threads.launches.values()].find(
      (launch) => launch.payload.title === `AgentEasel title · EASEL-3 · ${started.value.id}`,
    )?.reference.threadId;
  await expect.poll(launched).toBeDefined();
  await expect
    .poll(() => t3.threads.groups.get(launched()!))
    .toEqual({ id: started.value.id, name: "EASEL-3 · Improve search" });
  await expect.poll(() => t3.threads.threadTitle(launched()!)).toBe("AgentEasel title · EASEL-3");
  await factory.awaitWorkerTitles();
  expect(legacy.map((threadId) => t3.threads.groups.has(threadId!))).toEqual([false, false]);
  expect(t3.threads.renames.filter((rename) => legacy.includes(rename.threadId))).toEqual([]);
});
