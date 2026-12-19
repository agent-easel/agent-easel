import { expect, it, type TestContext } from "@effect/vitest";
import { assertOk } from "./support/domain-setup.ts";
import { prepared } from "./support/prepared-runner.ts";
import {
  allTurnsEnd,
  handoffFlow,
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
  expect(t3.threads.threadTitle(worker.threadId)).toBe("EASEL-1 Entry worker · Flat list");
  expect(t3.threads.launchCalls).toBe(1);
});
