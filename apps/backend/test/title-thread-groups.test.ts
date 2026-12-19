import { assert, expect, it, type TestContext } from "@effect/vitest";
import { DatabaseSync } from "node:sqlite";
import { assertOk } from "./support/domain-setup.ts";
import { prepared } from "./support/prepared-runner.ts";
import {
  enableRunTitles,
  holdTitleThreadLaunch,
  loseTitleThreadLaunchReply,
  titleThreadLaunchRecorded,
  titleThreadReference,
  titleThreadStopRequested,
} from "./support/scenarios.ts";

type Fixture = Awaited<ReturnType<typeof prepared>>;
type ControlledThreads = Fixture["t3"]["threads"];

const compactTitle = "AgentEasel title · EASEL-1";
const launchTitle = (runId: string) => `AgentEasel title · EASEL-1 · ${runId}`;
const groupNamed = (runId: string, title: string) => ({ id: runId, name: `EASEL-1 · ${title}` });

function holdWorkerLaunches(c: TestContext, threads: ControlledThreads) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  threads.beforeLaunch = async (payload) => {
    if (!payload.title.startsWith("AgentEasel title · ")) await held;
  };
  c.onTestFinished(() => release());
  return release;
}

async function titleThreadRun(c: Parameters<typeof prepared>[0], { grouped = true } = {}) {
  const fixture = await prepared(c);
  fixture.t3.contract.support.threadGroups = grouped;
  await enableRunTitles(fixture.f);
  return fixture;
}

async function titleThreadBound(f: Fixture["f"], t3: Fixture["t3"], runId: string) {
  await expect
    .poll(async () => assertOk(await f.getRun(runId)).titleGeneration?.threadLink)
    .toBeTruthy();
  return titleThreadLaunchRecorded(t3);
}

const workerThreadId = (threads: ControlledThreads) =>
  [...threads.launches.values()].find((launch) => launch.payload.title.startsWith("EASEL-1 "))
    ?.reference.threadId;

it("the title thread joins its Run group as the only member and reads compact before any Worker exists", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);

  // Act
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);

  // Assert
  const { threadId } = titleThreadReference(t3);
  await expect
    .poll(() => t3.threads.groups.get(threadId))
    .toEqual(groupNamed(started.id, "Improve search"));
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);
  expect([...t3.threads.launches.values()].map((launch) => launch.payload.title)).toEqual([
    launchTitle(started.id),
  ]);
});

it("a Worker bound after the title thread joins the same single group", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  const releaseWorkers = holdWorkerLaunches(c, t3.threads);
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);

  // Act
  releaseWorkers();

  // Assert
  await expect.poll(() => workerThreadId(t3.threads)).toBeDefined();
  const worker = workerThreadId(t3.threads)!;
  await expect
    .poll(() => t3.threads.groups.get(worker))
    .toEqual(groupNamed(started.id, "Improve search"));
  expect([...t3.threads.groups.values()]).toEqual([
    groupNamed(started.id, "Improve search"),
    groupNamed(started.id, "Improve search"),
  ]);
  await expect.poll(() => t3.threads.threadTitle(worker)).toBe("Entry worker · EASEL-1");
});

it("a title thread bound after a Worker, and after a Run rename, joins the same group under the latest title", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  const releaseTitleThread = holdTitleThreadLaunch(t3);
  const started = assertOk(await f.startRun(input));
  await expect.poll(() => workerThreadId(t3.threads)).toBeDefined();
  const worker = workerThreadId(t3.threads)!;
  await expect.poll(() => t3.threads.threadTitle(worker)).toBe("Entry worker · EASEL-1");
  assertOk(await f.renameRun(started.id, { title: "Search ranking" }));

  // Act
  delete t3.threads.beforeLaunch;
  releaseTitleThread();
  await titleThreadBound(f, t3, started.id);

  // Assert
  const { threadId } = titleThreadReference(t3);
  await expect
    .poll(() => [t3.threads.groups.get(worker), t3.threads.groups.get(threadId)], {
      timeout: 10_000,
    })
    .toEqual([groupNamed(started.id, "Search ranking"), groupNamed(started.id, "Search ranking")]);
  await expect.poll(() => t3.threads.threadTitle(threadId), { timeout: 10_000 }).toBe(compactTitle);
});

it("a manual Run rename updates the group header while the title thread is its only member", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);

  // Act
  assertOk(await f.renameRun(started.id, { title: "Polish search" }));

  // Assert
  await expect
    .poll(() => t3.threads.groups.get(threadId))
    .toEqual(groupNamed(started.id, "Polish search"));
  await f.awaitWorkerTitles();
  expect(t3.threads.threadTitle(threadId)).toBe(compactTitle);
});

it("a generated Run title arriving while the title thread is the only member updates its group header", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  const started = assertOk(await f.startRun(input));
  const launch = await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);

  // Act
  const applied = await f.runtime.title({
    arguments: {
      titleGenerationId: /titleGenerationId "([^"]+)"/.exec(launch.message)?.[1],
      title: "Search ranking",
    },
  });

  // Assert
  expect(applied.code).toBe("TITLE_APPLIED");
  await expect
    .poll(() => t3.threads.groups.get(threadId))
    .toEqual(groupNamed(started.id, "Search ranking"));
});

it("a title thread whose grouping request fails keeps its launch title and never blocks the Run", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  t3.threads.setGroup = async () => {
    throw Error("Grouping refused");
  };

  // Act
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  await expect.poll(() => workerThreadId(t3.threads)).toBeDefined();
  await f.awaitWorkerTitles();

  // Assert
  const { threadId } = titleThreadReference(t3);
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.groups.size).toBe(0);
});

it("a title thread keeps its launch title while grouping is supported but rename is not", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  t3.contract.support.rename = false;

  // Act
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);

  // Assert
  const { threadId } = titleThreadReference(t3);
  await expect
    .poll(() => t3.threads.groups.get(threadId))
    .toEqual(groupNamed(started.id, "Improve search"));
  await f.awaitWorkerTitles();
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
});

it("a title thread stays ungrouped and keeps its launch title when grouping is unsupported", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c, { grouped: false });

  // Act
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  await f.awaitWorkerTitles();

  // Assert
  const { threadId } = titleThreadReference(t3);
  expect(t3.threads.groups.get(threadId)).toBeUndefined();
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
  expect(t3.threads.renames).toEqual([]);
});

it("a title thread the user moved out of its group between assignment and shortening keeps its title and location", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  let groupWrites = 0;
  const write = t3.threads.setGroup.bind(t3.threads);
  t3.threads.setGroup = async (target, id, group) => {
    groupWrites++;
    await write(target, id, group);
    t3.threads.groups.set(id, { id: "personal", name: "Mine" });
  };

  // Act
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => groupWrites).toBe(1);
  assertOk(await f.renameRun(started.id, { title: "Noticed the move" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.groups.get(threadId)).toEqual({ id: "personal", name: "Mine" });
  expect(groupWrites).toBe(1);
});

it("a title thread already in another group is not moved into the Run group or renamed", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  const read = t3.threads.readGroup.bind(t3.threads);
  t3.threads.readGroup = async (target, id) => {
    t3.threads.groups.set(id, { id: "personal", name: "Mine" });
    return read(target, id);
  };
  let groupWrites = 0;
  const write = t3.threads.setGroup.bind(t3.threads);
  t3.threads.setGroup = async (target, id, group) => {
    groupWrites++;
    await write(target, id, group);
  };

  // Act
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  assertOk(await f.renameRun(started.id, { title: "Later" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.groups.get(threadId)).toEqual({ id: "personal", name: "Mine" });
  expect(groupWrites).toBe(0);
});

it("the title thread returns to its launch title on the next Run title change after grouping disappears and is never compacted again", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);
  await f.awaitWorkerTitles();
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  await f.awaitWorkerTitles();
  expect(t3.threads.threadTitle(threadId)).toBe(compactTitle);

  // Act
  assertOk(await f.renameRun(started.id, { title: "Flat list" }));
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
  t3.contract.support.threadGroups = true;
  assertOk(await f.recheckConnection());
  assertOk(await f.renameRun(started.id, { title: "Grouped again" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    compactTitle,
    launchTitle(started.id),
  ]);
});

it("a compact title acknowledged after grouping disappeared cannot win over the restored launch title", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  const releaseReply = t3.threads.holdRenameReply();
  const compact = t3.threads.nextRename();
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  expect(await compact).toMatchObject({ title: compactTitle });
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  let inspections = 0;
  t3.contract.beforeInspection = () => {
    inspections++;
  };
  assertOk(await f.renameRun(started.id, { title: "Flat list" }));
  await expect.poll(() => inspections).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Act
  releaseReply();

  // Assert
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
  await f.awaitWorkerTitles();
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    compactTitle,
    launchTitle(started.id),
  ]);
});

it("a restart with the title thread's compact rename in flight retries it with the same request id", async (c) => {
  // Arrange
  const fixture = await titleThreadRun(c);
  const { f, t3, input } = fixture;
  t3.threads.afterRename = () => new Promise<void>(() => {});
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  const renamesOfTitleThread = () =>
    t3.threads.renames.filter((rename) => rename.threadId === threadId);
  await expect.poll(() => renamesOfTitleThread().length).toBe(1);
  delete t3.threads.afterRename;

  // Act
  await fixture.reopen();

  // Assert
  await expect.poll(() => renamesOfTitleThread().length).toBe(2);
  const [lost, retried] = renamesOfTitleThread();
  expect(lost?.title).toBe(compactTitle);
  expect(retried).toEqual(lost);
  await fixture.f.awaitWorkerTitles();
  expect(t3.threads.threadTitle(threadId)).toBe(compactTitle);
  expect(t3.threads.launchCalls).toBe(2);
});

it("a title thread recovered after a lost launch reply is grouped and compacted without another launch", async (c) => {
  // Arrange
  const fixture = await titleThreadRun(c);
  const { f, t3, input } = fixture;
  loseTitleThreadLaunchReply(t3);
  const started = assertOk(await f.startRun(input));
  await titleThreadLaunchRecorded(t3);
  const { threadId } = titleThreadReference(t3);

  // Act
  await f.reconcileRuns();

  // Assert
  await expect
    .poll(() => t3.threads.groups.get(threadId))
    .toEqual(groupNamed(started.id, "Improve search"));
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);
  expect(t3.threads.launchCalls).toBe(2);
});

it("a title thread whose launch was sent before the upgrade stays legacy, while a Run started afterwards is grouped and compacted", async (c) => {
  // Arrange
  const fixture = await titleThreadRun(c);
  const { t3, input } = fixture;
  const launchThread = t3.threads.launchThread.bind(t3.threads);
  loseTitleThreadLaunchReply(t3);
  const earlier = assertOk(await fixture.f.startRun(input));
  await titleThreadLaunchRecorded(t3);
  const { threadId } = titleThreadReference(t3);
  await fixture.reopenWithDatabase((databasePath) => {
    const database = new DatabaseSync(databasePath);
    database.exec(
      "UPDATE run_title_generations SET title_naming='legacy', title_acknowledged=NULL, group_membership=NULL",
    );
    database.close();
  });
  const { f } = fixture;

  // Act
  await f.reconcileRuns();
  await expect
    .poll(async () => assertOk(await f.getRun(earlier.id)).titleGeneration?.threadLink)
    .toBeTruthy();
  assertOk(await f.renameRun(earlier.id, { title: "Renamed after upgrade" }));
  await f.awaitWorkerTitles();
  t3.threads.launchThread = launchThread;
  const later = assertOk(await f.startRun({ ...input, requestId: "start-two" }));
  const laterTitle = `AgentEasel title · EASEL-2 · ${later.id}`;
  const laterThread = () =>
    [...t3.threads.launches.values()].find((launch) => launch.payload.title === laterTitle)
      ?.reference.threadId;
  await expect.poll(laterThread).toBeDefined();
  await expect
    .poll(() => t3.threads.groups.get(laterThread()!))
    .toEqual({ id: later.id, name: expect.stringContaining("EASEL-2") });
  await expect
    .poll(() => t3.threads.threadTitle(laterThread()!))
    .toBe("AgentEasel title · EASEL-2");

  // Assert
  expect(t3.threads.groups.get(threadId)).toBeUndefined();
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(earlier.id));
  expect(t3.threads.renames.filter((rename) => rename.threadId === threadId)).toEqual([]);
});

it("Archive before a lost title launch reply is recovered neither groups nor renames the title thread, which is still stopped", async (c) => {
  // Arrange
  const fixture = await titleThreadRun(c);
  const { f, t3, input } = fixture;
  loseTitleThreadLaunchReply(t3);
  const started = assertOk(await f.startRun(input));
  await titleThreadLaunchRecorded(t3);
  const stopped = titleThreadStopRequested(t3);

  // Act
  assert((await f.archiveRun(started.id)).ok);
  await f.reconcileRuns();

  // Assert
  const { threadId } = titleThreadReference(t3);
  expect((await stopped).threadId).toBe(threadId);
  await f.awaitWorkerTitles();
  expect(t3.threads.groups.get(threadId)).toBeUndefined();
  expect(t3.threads.renames.filter((rename) => rename.threadId === threadId)).toEqual([]);
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
});

it("a group assignment still in flight at Archive neither shortens the title thread nor renames it", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  let assign = () => {};
  const assigned = new Promise<void>((resolve) => {
    assign = resolve;
  });
  const write = t3.threads.setGroup.bind(t3.threads);
  t3.threads.setGroup = async (target, id, group) => {
    await assigned;
    await write(target, id, group);
  };
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  assert((await f.archiveRun(started.id)).ok);

  // Act
  assign();
  await f.reconcileRuns();
  await f.awaitWorkerTitles();

  // Assert
  const { threadId } = titleThreadReference(t3);
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
});

it("a group sync that reached the title thread before Archive writes no group afterwards", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  let answer = () => {};
  const unanswered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const read = t3.threads.readGroup.bind(t3.threads);
  let started = 0;
  let answered = 0;
  t3.threads.readGroup = async (target, id) => {
    started++;
    await unanswered;
    const group = await read(target, id);
    answered++;
    return group;
  };
  const run = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, run.id);
  await expect.poll(() => started).toBeGreaterThan(0);
  assert((await f.archiveRun(run.id)).ok);

  // Act
  answer();
  await expect.poll(() => answered).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 50));

  // Assert
  const { threadId } = titleThreadReference(t3);
  expect(t3.threads.groups.get(threadId)).toBeUndefined();
  expect(t3.threads.renames).toEqual([]);
});
