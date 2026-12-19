import { expect, it, type TestContext } from "@effect/vitest";
import { assertOk } from "./support/domain-setup.ts";
import { prepared } from "./support/prepared-runner.ts";
import {
  allTurnsEnd,
  handoffFlow,
  heldWorkerRename,
  resultReleasedToSecondWorker,
  collidingEntryFlow,
  loopConditionFlow,
  observeFor,
  resultReported,
  resultReleasedToSameWorker,
  settled,
  workerAtWork,
} from "./support/scenarios.ts";
import { placingGraph, reviewPanelGraph, savedFlow, toEnding } from "./support/subflow.ts";

it("groups parallel Subflow Workers by Run even when simultaneous Runs share a title", async (c) => {
  // Arrange
  const { f, t3, input, agent, world } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const child = await savedFlow(f, { name: "Review", graph: reviewPanelGraph(agent.id) });
  const parent = await savedFlow(f, {
    name: "Release",
    graph: { ...placingGraph(child.id), connections: [toEnding("inner-0", "approved", "done")] },
  });
  const request = {
    ...input,
    flowId: parent.id,
    title: "Shared",
    titleProvenance: "manual" as const,
  };
  async function members(runId: string) {
    const detail = await observeFor(
      "both nested workers",
      world,
      runId,
      (value) => value.blocks.filter((b) => b.threadId).length === 2,
    );
    return detail.blocks.filter((b) => b.threadId).map((b) => t3.threads.groups.get(b.threadId!));
  }

  // Act
  const first = assertOk(await f.startRun(request));
  const second = assertOk(await f.startRun({ ...request, requestId: "start-two" }));
  const firstMembers = await members(first.id);
  const secondMembers = await members(second.id);

  // Assert
  const one = { id: first.id, name: "EASEL-1 · Shared" };
  const two = { id: second.id, name: "EASEL-2 · Shared" };
  expect(firstMembers).toEqual([one, one]);
  expect(secondMembers).toEqual([two, two]);
  expect(t3.threads.launchCalls).toBe(4);
});

it("keeps the number and a single line of title within the native group limit", async (c) => {
  // Arrange
  const { world, input, t3 } = await prepared(c);
  t3.contract.support.threadGroups = true;

  // Act
  const worker = await workerAtWork(world, {
    ...input,
    title: "Test\u0085\n\u001f\u007f\u009f\u2028\u2029\ufeff" + "a".repeat(100),
  });

  // Assert
  expect(t3.threads.groups.get(worker.threadId)?.name).toBe("EASEL-1 · Test " + "a".repeat(65));
});

it("keeps group names readable across control-only and mixed Run renames", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  const name = () => t3.threads.groups.get(worker.threadId)?.name;

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "First\u0085Second\u0007Third" }));
  await expect.poll(name).toBe("EASEL-1 · First Second Third");
  assertOk(await f.renameRun(worker.runId, { title: "\u0085\u001b\u007f" }));
  await expect.poll(name).toBe("EASEL-1");
  assertOk(await f.renameRun(worker.runId, { title: "Restored" }));

  // Assert
  await expect.poll(name).toBe("EASEL-1 · Restored");
});

it("leaves a removed Worker alone across duplicate Start, revisit and restart", async (c) => {
  // Arrange
  const fixture = await prepared(c, loopConditionFlow);
  const { world, input, t3 } = fixture;
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  expect(t3.threads.groups.delete(worker.threadId)).toBe(true);

  // Act
  await fixture.reopen();
  expect(assertOk(await fixture.f.startRun(input)).id).toBe(worker.runId);
  await resultReported(world, worker);
  await resultReleasedToSameWorker(world, worker);

  // Assert
  expect(t3.threads.groups.size).toBe(0);
  expect(t3.threads.launchCalls).toBe(1);
});

it("groups only the first binding when the same thread is delivered twice", async (c) => {
  // Arrange
  const { f, input, t3 } = await prepared(c, collidingEntryFlow);
  t3.contract.support.threadGroups = true;
  const launch = t3.threads.launchThread.bind(t3.threads);
  const assignments: string[] = [];
  t3.threads.launchThread = async (target, payload) => ({
    ...(await launch(target, payload)),
    threadId: "same-thread",
  });
  t3.threads.setGroup = async (_, id) => {
    assignments.push(id);
  };

  // Act
  assertOk(await f.startRun(input));
  assertOk(await f.reconcileRuns());

  // Assert
  expect(t3.threads.launchCalls).toBe(2);
  expect(assignments).toEqual(["same-thread"]);
});

it("settles while a grouping request is still pending and ignores its later refusal", async (c) => {
  // Arrange
  const { world, input, t3, f } = await prepared(c);
  t3.contract.support.threadGroups = true;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested: string[] = [];
  t3.threads.setGroup = async (_, id) => {
    requested.push(id);
    await held;
    throw Error("Tool disabled");
  };
  const worker = await workerAtWork(world, input);
  expect(requested).toEqual([worker.threadId]);

  // Act
  t3.contract.support.threadGroups = false;
  await resultReported(world, worker);
  allTurnsEnd(world, worker);
  await settled(world, worker);
  release();
  await f.reconcileRuns();

  // Assert
  expect(assertOk(await f.getRun(worker.runId)).lifecycle).toBe("settled");
  await f.awaitWorkerTitles();
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe("EASEL-1 Entry worker · Improve search");
  expect(t3.threads.launchCalls).toBe(1);
});

it.for([
  { enabled: true, count: 2 },
  { enabled: false, count: 1 },
])("after restart a later Worker respects grouping support %s", async ({ enabled, count }, c) => {
  // Arrange
  const fixture = await prepared(c, handoffFlow);
  const { world, input, t3 } = fixture;
  t3.contract.support.threadGroups = true;
  const first = await workerAtWork(world, input);
  const group = { id: first.runId, name: "EASEL-1 · Improve search" };
  expect(t3.threads.groups.get(first.threadId)).toEqual(group);

  // Act
  t3.contract.support.threadGroups = enabled;
  await fixture.reopen();
  const second = await resultReleasedToSecondWorker(world, await resultReported(world, first));
  expect(t3.threads.groups.get(first.threadId)).toEqual(group);

  // Assert
  expect(second.threadId).not.toBe(first.threadId);
  expect([...t3.threads.groups.values()]).toEqual(Array(count).fill(group));
  expect(t3.threads.launchCalls).toBe(2);
});

async function delayedGroupWrite(c: TestContext, heldTitle: string) {
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  const write = t3.threads.setGroup.bind(t3.threads);
  t3.threads.setGroup = async (target, id, group) => {
    if (group.name === "EASEL-1 · " + heldTitle) {
      started = true;
      await held;
    }
    await write(target, id, group);
  };
  const worker = await workerAtWork(world, input);
  if (heldTitle === "Intermediate") assertOk(await f.renameRun(worker.runId, { title: heldTitle }));
  await expect.poll(() => started).toBe(true);

  return { f, t3, worker, release };
}

it.for(["Improve search", "Intermediate"])(
  "keeps the newest group name when %s is delayed",
  async (heldTitle, c) => {
    // Arrange
    const { f, t3, worker, release } = await delayedGroupWrite(c, heldTitle);

    // Act
    assertOk(await f.renameRun(worker.runId, { title: "Second" }));
    assertOk(await f.renameRun(worker.runId, { title: "Latest" }));
    await f.awaitWorkerTitles();
    release();

    // Assert
    await expect.poll(() => t3.threads.groups.get(worker.threadId)?.name).toBe("EASEL-1 · Latest");
    expect(t3.threads.launchCalls).toBe(1);
  },
);

it("leaves membership untouched when support disappears during a rename", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  const initial = t3.threads.groups.get(worker.threadId);
  let checked = false;
  t3.threads.readGroup = async () => {
    t3.contract.support.threadGroups = false;
    assertOk(await f.recheckConnection());
    checked = true;
    return initial ?? null;
  };

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Changed" }));
  await expect.poll(() => checked).toBe(true);
  await resultReported(world, worker);
  allTurnsEnd(world, worker);
  await settled(world, worker);

  // Assert
  expect(t3.threads.groups.get(worker.threadId)).toEqual(initial);
  expect(t3.threads.launchCalls).toBe(1);
});

async function changedMembership(c: TestContext, state: string) {
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  t3.contract.support.threadGroups = true;
  const first = await workerAtWork(world, input);
  const second = await resultReleasedToSecondWorker(world, await resultReported(world, first));
  const groups = t3.threads.groups;
  if (state === "moved") groups.set(first.threadId, { id: "personal", name: "Mine" });
  if (state === "ungrouped") groups.delete(first.threadId);
  const original = groups.get(first.threadId);
  const writes: string[] = [];
  const write = t3.threads.setGroup.bind(t3.threads);
  t3.threads.setGroup = async (target, id, group) => {
    writes.push(id);
    if (state === "refused" && id === first.threadId) throw Error("Access denied");
    await write(target, id, group);
  };
  t3.contract.support.rename = false;

  return { f, t3, groups, first, second, original, writes };
}

it.for(["moved", "ungrouped", "refused"])(
  "renames remaining members after one Worker is %s",
  async (state, c) => {
    // Arrange
    const { f, t3, groups, first, second, original, writes } = await changedMembership(c, state);

    // Act
    assertOk(await f.renameRun(first.runId, { title: "Updated" }));

    // Assert
    await expect.poll(() => groups.get(second.threadId)?.name).toBe("EASEL-1 · Updated");
    expect(groups.get(first.threadId)).toEqual(original);
    expect(writes.includes(first.threadId)).toBe(state === "refused");
    expect(t3.threads.launchCalls).toBe(2);
  },
);

it("keeps the existing group unchanged when Labs is disabled before rename and settlement", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe("Entry worker · EASEL-1");
  const original = t3.threads.groups.get(worker.threadId);
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  const reads: string[] = [];
  t3.threads.readGroup = async (_, id) => {
    reads.push(id);
    return original ?? null;
  };

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await f.awaitWorkerTitles();
  await resultReported(world, worker);
  allTurnsEnd(world, worker);
  await settled(world, worker);

  // Assert
  expect(reads).toEqual([]);
  expect(t3.threads.groups.get(worker.threadId)).toEqual(original);
  expect(t3.threads.threadTitle(worker.threadId)).toBe("Entry worker · EASEL-1");
  expect(t3.threads.launchCalls).toBe(1);
});

const fullTitle = (title = "Improve search") => `EASEL-1 Entry worker · ${title}`;
const compactTitle = "Entry worker · EASEL-1";

it("compacts a root Worker once its Run group is confirmed and then renames only the group", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Renamed" }));

  // Assert
  await expect
    .poll(() => t3.threads.groups.get(worker.threadId))
    .toEqual({ id: worker.runId, name: "EASEL-1 · Renamed" });
  await f.awaitWorkerTitles();
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
  expect([...t3.threads.launches.values()].map((launch) => launch.payload.title)).toEqual([
    fullTitle(),
  ]);
});

type ControlledThreads = Awaited<ReturnType<typeof prepared>>["t3"]["threads"];

async function groupChangedBeforeShortening(
  c: TestContext,
  change: (threads: ControlledThreads, threadId: string) => void,
) {
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const read = t3.threads.readGroup.bind(t3.threads);
  const writes: string[] = [];
  const write = t3.threads.setGroup.bind(t3.threads);
  t3.threads.setGroup = async (target, id, group) => {
    writes.push(group.name);
    await write(target, id, group);
  };
  let reads = 0;
  t3.threads.readGroup = async (target, id) => {
    if (reads++) change(t3.threads, id);
    return read(target, id);
  };
  const worker = await workerAtWork(world, input);
  await expect.poll(() => reads).toBeGreaterThan(1);
  await f.awaitWorkerTitles();
  return { f, t3, worker, writes };
}

it.for([
  {
    state: "moved",
    change: (threads: ControlledThreads, id: string) =>
      threads.groups.set(id, { id: "personal", name: "Mine" }),
    group: () => ({ id: "personal", name: "Mine" }),
  },
  {
    state: "unreadable",
    change: () => {
      throw Error("Read failed");
    },
    group: (runId: string) => ({ id: runId, name: "EASEL-1 · Improve search" }),
  },
])(
  "keeps the full title and membership when the group is $state before shortening",
  async ({ change, group }, c) => {
    // Arrange
    const { f, t3, worker, writes } = await groupChangedBeforeShortening(c, change);

    // Act
    assertOk(await f.renameRun(worker.runId, { title: "Later" }));

    // Assert
    await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Later"));
    await f.awaitWorkerTitles();
    expect(t3.threads.renames.map((rename) => rename.title)).toEqual([fullTitle("Later")]);
    expect(writes).toEqual(["EASEL-1 · Improve search"]);
    expect(t3.threads.groups.get(worker.threadId)).toEqual(group(worker.runId));
  },
);

it("keeps the full title while grouping is supported but rename is not", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  t3.contract.support.rename = false;

  // Act
  const worker = await workerAtWork(world, input);

  // Assert
  await expect
    .poll(() => t3.threads.groups.get(worker.threadId))
    .toEqual({ id: worker.runId, name: "EASEL-1 · Improve search" });
  await f.awaitWorkerTitles();
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
});

it("a delayed full-title acknowledgement leaves the compact rename pending until it applies", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  let assign = () => {};
  const assigned = new Promise<void>((resolve) => {
    assign = resolve;
  });
  const write = t3.threads.setGroup.bind(t3.threads);
  t3.threads.setGroup = async (target, id, group) => {
    await assigned;
    await write(target, id, group);
  };
  const worker = await workerAtWork(world, input);
  const { sent, release } = await heldWorkerRename(world, worker.runId, "Full rename");
  expect(sent.title).toBe(fullTitle("Full rename"));
  const compact = t3.threads.nextRename();

  // Act
  assign();
  await expect.poll(() => t3.threads.groups.get(worker.threadId)?.id).toBe(worker.runId);
  release();

  // Assert
  expect(await compact).toMatchObject({ title: compactTitle });
  await f.awaitWorkerTitles();
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  const ids = t3.threads.renames.map((rename) => rename.clientRequestId);
  expect(new Set(ids).size).toBe(ids.length);
});

it("a restart with a compact rename in flight retries it with the same request id", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  t3.threads.afterRename = () => new Promise<void>(() => {});
  const compact = t3.threads.nextRename();
  const worker = await workerAtWork(world, input);
  const lost = await compact;
  expect(lost.title).toBe(compactTitle);
  delete t3.threads.afterRename;

  // Act
  const retried = t3.threads.nextRename();
  await fixture.reopen();

  // Assert
  expect(await retried).toEqual(lost);
  await fixture.f.awaitWorkerTitles();
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  expect(t3.threads.launchCalls).toBe(1);
});

it("a Worker recovered after a lost launch reply is grouped and compacted without another launch", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { t3, input } = fixture;
  t3.contract.support.threadGroups = true;
  t3.threads.loseLaunchReply = true;
  const started = assertOk(await fixture.f.startRun(input));
  await expect.poll(() => t3.threads.launches.size).toBe(1);
  const [launch] = [...t3.threads.launches.values()];
  t3.threads.loseLaunchReply = false;

  // Act
  await fixture.reopen();
  await fixture.f.reconcileRuns();

  // Assert
  const threadId = launch!.reference.threadId;
  await expect.poll(() => t3.threads.threadTitle(threadId)).toBe(compactTitle);
  expect(t3.threads.groups.get(threadId)).toEqual({
    id: started.id,
    name: "EASEL-1 · Improve search",
  });
  expect(launch!.payload.title).toBe(fullTitle());
  expect(t3.threads.launchCalls).toBe(1);
});

it("archiving a Run before its group is confirmed leaves the Worker title alone", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  let assign = () => {};
  const assigned = new Promise<void>((resolve) => {
    assign = resolve;
  });
  const write = t3.threads.setGroup.bind(t3.threads);
  t3.threads.setGroup = async (target, id, group) => {
    await assigned;
    await write(target, id, group);
  };
  const worker = await workerAtWork(world, input);
  assertOk(await f.archiveRun(worker.runId));

  // Act
  assign();

  // Assert
  await expect.poll(() => t3.threads.groups.get(worker.threadId)?.id).toBe(worker.runId);
  await f.awaitWorkerTitles();
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
});
