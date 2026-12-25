import { assert, expect, it, type TestContext } from "@effect/vitest";
import { assertOk } from "./support/domain-setup.ts";
import { prepared } from "./support/prepared-runner.ts";
import {
  capabilityFromLaunchPrompt,
  countedInspections,
  enableRunTitles,
  holdGroupReads,
  holdNextGroupWrite,
  holdTitleDispatchBeforeLaunch,
  holdTitleThreadLaunch,
  loseTitleThreadLaunchReply,
  refuseGroupWritesAfterDispatch,
  titleThreadLaunchRecorded,
  titleThreadReference,
  titleThreadStopRequested,
} from "./support/scenarios.ts";

type Fixture = Awaited<ReturnType<typeof prepared>>;
type ControlledThreads = Fixture["t3"]["threads"];

const compactTitle = "AgentEasel title · EASEL-1";
const launchTitle = (runId: string) => `AgentEasel title · EASEL-1 · ${runId}`;
const groupNamed = (runId: string, title: string) => ({ id: runId, name: `EASEL-1 · ${title}` });
const compactWorkerTitle = "Entry worker · EASEL-1";
const personal = { id: "personal", name: "Mine" };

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

async function titleThreadRun(c: TestContext) {
  const fixture = await prepared(c);
  fixture.t3.contract.support.threadGroups = true;
  await enableRunTitles(fixture.f);
  return fixture;
}

async function titleThreadBound(f: Fixture["f"], t3: Fixture["t3"], runId: string) {
  await expect
    .poll(async () => assertOk(await f.getRun(runId)).titleGeneration?.threadLink)
    .toBeTruthy();
  return titleThreadLaunchRecorded(t3);
}

const isTitleThread = (threads: ControlledThreads, id: string) =>
  [...threads.launches.values()].some(
    (launch) =>
      launch.reference.threadId === id && launch.payload.title.startsWith("AgentEasel title · "),
  );

const workerThreadId = (threads: ControlledThreads) =>
  [...threads.launches.values()].find((launch) => launch.payload.title.startsWith("EASEL-1 "))
    ?.reference.threadId;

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
  const titleLaunch = holdTitleThreadLaunch(t3);
  const started = assertOk(await f.startRun(input));
  await titleLaunch.sent;
  await expect.poll(() => workerThreadId(t3.threads)).toBeDefined();
  const worker = workerThreadId(t3.threads)!;
  await expect.poll(() => t3.threads.threadTitle(worker)).toBe("Entry worker · EASEL-1");
  assertOk(await f.renameRun(started.id, { title: "Search ranking" }));

  // Act
  titleLaunch.release();
  await titleThreadBound(f, t3, started.id);

  // Assert
  const { threadId } = titleThreadReference(t3);
  await expect
    .poll(() => [t3.threads.groups.get(worker), t3.threads.groups.get(threadId)])
    .toEqual([groupNamed(started.id, "Search ranking"), groupNamed(started.id, "Search ranking")]);
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);
});

it("a Run renamed by hand before the title launch is sent never launches the title thread, and the Worker group follows the manual title", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  const releaseWorkers = holdWorkerLaunches(c, t3.threads);
  const titleDispatch = holdTitleDispatchBeforeLaunch(t3);
  const started = assertOk(await f.startRun(input));
  await titleDispatch.held;
  assertOk(await f.renameRun(started.id, { title: "Search ranking" }));

  // Act
  titleDispatch.release();
  releaseWorkers();

  // Assert
  await expect.poll(() => workerThreadId(t3.threads)).toBeDefined();
  const worker = workerThreadId(t3.threads)!;
  await expect
    .poll(() => t3.threads.groups.get(worker))
    .toEqual(groupNamed(started.id, "Search ranking"));
  await expect.poll(() => t3.threads.threadTitle(worker)).toBe("Entry worker · EASEL-1");
  await f.reconcileRuns();
  await f.awaitWorkerTitles();
  expect([...t3.threads.launches.values()].map((launch) => launch.payload.title)).toEqual([
    "EASEL-1 Entry worker · Improve search",
  ]);
  expect([...t3.threads.groups.keys()]).toEqual([worker]);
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

it("a generated Run title equal to the current title leaves compact titles alone after grouping disappears", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  const started = assertOk(await f.startRun(input));
  const launch = await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);
  await f.awaitWorkerTitles();
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());

  // Act
  const applied = await f.runtime.title({
    arguments: {
      titleGenerationId: capabilityFromLaunchPrompt(launch),
      title: "Improve search",
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await f.awaitWorkerTitles();

  // Assert
  expect(applied.code).toBe("TITLE_APPLIED");
  expect(t3.threads.threadTitle(threadId)).toBe(compactTitle);
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
});

function groupWritesTo(threads: ControlledThreads, write: (id: string) => Promise<void> | void) {
  const ids: string[] = [];
  const set = threads.setGroup.bind(threads);
  threads.setGroup = async (target, id, group) => {
    ids.push(id);
    await set(target, id, group);
    await write(id);
  };
  return ids;
}

it("a title thread whose group assignment applied but lost its receipt is not regrouped after the user removed it", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  const writes = groupWritesTo(t3.threads, () => {
    throw Error("Lost response after remote acceptance");
  });
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect
    .poll(() => t3.threads.groups.get(threadId))
    .toEqual(groupNamed(started.id, "Improve search"));
  t3.threads.groups.delete(threadId);
  const read = holdGroupReads(t3.threads);

  // Act
  assertOk(await f.renameRun(started.id, { title: "Later" }));
  await read.reached;
  read.release();
  await read.answered;
  await new Promise((resolve) => setTimeout(resolve, 20));
  await f.awaitWorkerTitles();

  // Assert
  expect(writes).toEqual([threadId]);
  expect(t3.threads.groups.get(threadId)).toBeUndefined();
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
});

function titleThreadGroupWriteNeverAnswers(threads: ControlledThreads) {
  return groupWritesTo(threads, async (id) => {
    if (isTitleThread(threads, id)) await new Promise<never>(() => {});
  });
}

it("a restart after a title thread's group assignment applied without a recorded receipt leaves the thread where the user put it", async (c) => {
  // Arrange
  const fixture = await titleThreadRun(c);
  const { t3, input } = fixture;
  const writes = titleThreadGroupWriteNeverAnswers(t3.threads);
  const started = assertOk(await fixture.f.startRun(input));
  await titleThreadBound(fixture.f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect
    .poll(() => t3.threads.groups.get(threadId))
    .toEqual(groupNamed(started.id, "Improve search"));
  await fixture.f.close();
  const sentBeforeRestart = [...writes];
  t3.threads.groups.delete(threadId);
  const read = holdGroupReads(t3.threads);

  // Act
  await fixture.reopen();
  await fixture.f.reconcileRuns();
  await read.reached;
  read.release();
  await read.answered;
  await new Promise((resolve) => setTimeout(resolve, 20));
  await fixture.f.awaitWorkerTitles();

  // Assert
  expect(sentBeforeRestart).toContain(threadId);
  expect(writes).toEqual(sentBeforeRestart);
  expect(t3.threads.groups.get(threadId)).toBeUndefined();
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
});

function firstReadFindsPersonalGroup(threads: ControlledThreads) {
  const read = threads.readGroup.bind(threads);
  let answered = false;
  threads.readGroup = async (target, id) => {
    threads.readGroup = read;
    threads.groups.set(id, personal);
    const group = await read(target, id);
    answered = true;
    return group;
  };
  return () => answered;
}

it("a title thread first found in another group stays out of the Run group after the user ungroups it", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  const releaseWorkers = holdWorkerLaunches(c, t3.threads);
  const firstRead = firstReadFindsPersonalGroup(t3.threads);
  const writes = groupWritesTo(t3.threads, () => {});
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(firstRead).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  t3.threads.groups.delete(threadId);

  // Act
  assertOk(await f.renameRun(started.id, { title: "Later" }));
  releaseWorkers();

  // Assert
  await expect.poll(() => workerThreadId(t3.threads)).toBeDefined();
  const worker = workerThreadId(t3.threads)!;
  await expect.poll(() => t3.threads.groups.get(worker)).toEqual(groupNamed(started.id, "Later"));
  await f.awaitWorkerTitles();
  expect(writes).toEqual([worker]);
  expect(t3.threads.groups.get(threadId)).toBeUndefined();
  expect(t3.threads.threadTitle(threadId)).toBe(launchTitle(started.id));
});

it("a restart recovery assignment held under the earlier Run title cannot overwrite the header of a later Run rename", async (c) => {
  // Arrange
  const fixture = await titleThreadRun(c);
  const { t3, input } = fixture;
  const write = t3.threads.setGroup.bind(t3.threads);
  const refused: string[] = [];
  t3.threads.setGroup = async (_target, id) => {
    refused.push(id);
    throw Error("T3 Code is restarting");
  };
  const started = assertOk(await fixture.f.startRun(input));
  await titleThreadBound(fixture.f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => refused).toContain(threadId);
  await fixture.f.close();
  t3.threads.setGroup = write;
  const recovery = holdNextGroupWrite(t3.threads);
  await fixture.reopen();
  await fixture.f.reconcileRuns();
  await recovery.reached;

  // Act
  assertOk(await fixture.f.renameRun(started.id, { title: "Latest" }));
  await Promise.race([t3.threads.nextRename(), new Promise((resolve) => setTimeout(resolve, 200))]);
  await fixture.f.awaitWorkerTitles();
  recovery.release();
  await recovery.finished;

  // Assert
  await expect
    .poll(() => t3.threads.groups.get(threadId))
    .toEqual(groupNamed(started.id, "Latest"));
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(t3.threads.groups.get(threadId)).toEqual(groupNamed(started.id, "Latest"));
});

function groupingWithdrawal(f: Fixture["f"], t3: Fixture["t3"]) {
  return async () => {
    t3.contract.support.threadGroups = false;
    assertOk(await f.recheckConnection());
  };
}

it("a title thread whose first group assignment T3 Code refused outright joins its Run group on the next Run title change", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  holdWorkerLaunches(c, t3.threads);
  let refusing = true;
  const refused = refuseGroupWritesAfterDispatch(t3.threads, () => refusing);
  const started = assertOk(await f.startRun(input));
  await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => refused).toEqual([threadId]);
  await f.awaitWorkerTitles();
  refusing = false;

  // Act
  assertOk(await f.renameRun(started.id, { title: "Later" }));

  // Assert
  await expect.poll(() => t3.threads.groups.get(threadId)).toEqual(groupNamed(started.id, "Later"));
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);
});

function unreadableGroupOnce(threads: ControlledThreads) {
  const read = threads.readGroup.bind(threads);
  let failed = false;
  threads.readGroup = async () => {
    threads.readGroup = read;
    failed = true;
    throw Error("Read failed");
  };
  return () => failed;
}

it("a title thread bound after grouping disappeared leaves compact titles alone although an earlier header sync was incomplete", async (c) => {
  // Arrange
  const { f, t3, input } = await titleThreadRun(c);
  const titleLaunch = holdTitleThreadLaunch(t3);
  const started = assertOk(await f.startRun(input));
  await titleLaunch.sent;
  await expect.poll(() => workerThreadId(t3.threads)).toBeDefined();
  const worker = workerThreadId(t3.threads)!;
  await expect.poll(() => t3.threads.threadTitle(worker)).toBe(compactWorkerTitle);
  await f.awaitWorkerTitles();
  const failedRead = unreadableGroupOnce(t3.threads);
  assertOk(await f.renameRun(started.id, { title: "Later" }));
  await expect.poll(failedRead).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await groupingWithdrawal(f, t3)();
  const inspections = countedInspections(t3);

  // Act
  titleLaunch.release();
  await titleThreadBound(f, t3, started.id);
  await expect.poll(inspections).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.groups.get(titleThreadReference(t3).threadId)).toBeUndefined();
  expect(t3.threads.threadTitle(worker)).toBe(compactWorkerTitle);
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactWorkerTitle]);
});

async function compactTitleThreadAndWorker(c: TestContext) {
  const fixture = await titleThreadRun(c);
  const { f, t3, input } = fixture;
  const started = assertOk(await f.startRun(input));
  const launch = await titleThreadBound(f, t3, started.id);
  const { threadId } = titleThreadReference(t3);
  await expect.poll(() => workerThreadId(t3.threads)).toBeDefined();
  const worker = workerThreadId(t3.threads)!;
  await expect
    .poll(() => [t3.threads.threadTitle(threadId), t3.threads.threadTitle(worker)])
    .toEqual([compactTitle, compactWorkerTitle]);
  await f.awaitWorkerTitles();
  const titleGenerationId = capabilityFromLaunchPrompt(launch);
  return { fixture, started, threadId, worker, titleGenerationId };
}

type CompactPair = Awaited<ReturnType<typeof compactTitleThreadAndWorker>>;

const titleChanges = [
  {
    change: "manual Run rename",
    apply: async ({ fixture, started }: CompactPair, title: string) => {
      assertOk(await fixture.f.renameRun(started.id, { title }));
    },
  },
  {
    change: "generated Run title",
    apply: async ({ fixture, titleGenerationId }: CompactPair, title: string) => {
      const applied = await fixture.f.runtime.title({ arguments: { titleGenerationId, title } });
      expect(applied.code).toBe("TITLE_APPLIED");
    },
  },
];

async function confirmedGroupingLossThenOutage({ fixture }: CompactPair) {
  await groupingWithdrawal(fixture.f, fixture.t3)();
  fixture.t3.connection.available = false;
  expect(assertOk(await fixture.f.recheckConnection()).state).toBe("unavailable");
}

const restoredTitles = ({ fixture, threadId, worker }: CompactPair) => [
  fixture.t3.threads.threadTitle(threadId),
  fixture.t3.threads.threadTitle(worker),
];

it.for(titleChanges)(
  "a $change after an outage that followed a confirmed grouping loss restores both compact titles once T3 Code answers",
  async ({ apply }, c) => {
    // Arrange
    const pair = await compactTitleThreadAndWorker(c);
    await confirmedGroupingLossThenOutage(pair);
    pair.fixture.t3.connection.available = true;

    // Act
    await apply(pair, "Flat list");

    // Assert
    await expect
      .poll(() => restoredTitles(pair))
      .toEqual([launchTitle(pair.started.id), "EASEL-1 Entry worker · Flat list"]);
  },
);

it("a manual Run rename while T3 Code stays unavailable after a restart that followed a confirmed grouping loss restores both compact titles after the next restart", async (c) => {
  // Arrange
  const pair = await compactTitleThreadAndWorker(c);
  const { fixture, started } = pair;
  await confirmedGroupingLossThenOutage(pair);
  await fixture.reopen();
  assertOk(await fixture.f.renameRun(started.id, { title: "Flat list" }));
  await fixture.f.awaitWorkerTitles();
  await fixture.f.close();
  fixture.t3.connection.available = true;

  // Act
  await fixture.reopen();
  await fixture.f.reconcileRuns();

  // Assert
  await expect
    .poll(() => restoredTitles(pair))
    .toEqual([launchTitle(started.id), "EASEL-1 Entry worker · Flat list"]);
});

it("a Run rename after an outage that followed grouping coming back leaves both compact titles alone", async (c) => {
  // Arrange
  const pair = await compactTitleThreadAndWorker(c);
  const { fixture, started, threadId, worker } = pair;
  const { f, t3 } = fixture;
  await groupingWithdrawal(f, t3)();
  t3.contract.support.threadGroups = true;
  assertOk(await f.recheckConnection());
  t3.connection.available = false;
  expect(assertOk(await f.recheckConnection()).state).toBe("unavailable");
  t3.connection.available = true;

  // Act
  assertOk(await f.renameRun(started.id, { title: "Later" }));

  // Assert
  await expect
    .poll(() => [t3.threads.groups.get(threadId), t3.threads.groups.get(worker)])
    .toEqual([groupNamed(started.id, "Later"), groupNamed(started.id, "Later")]);
  await f.awaitWorkerTitles();
  expect(restoredTitles(pair)).toEqual([compactTitle, compactWorkerTitle]);
});
