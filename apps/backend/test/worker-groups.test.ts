import { assert, expect, it, type TestContext } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { copyFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import type { LiveChanges } from "../src/live-changes.ts";
import { openWorkerGroups } from "../src/runner/worker-groups.ts";
import { openWorkerTitleDispatch } from "../src/runner/worker-title-dispatch.ts";
import type { RunStore } from "../src/runner/run-store/run-store.ts";
import type { RunRow } from "../src/runner/runner-types.ts";
import { T3Failure } from "../src/t3/connection.ts";
import { ControlledT3 } from "./support/controlled-t3.ts";
import { assertOk } from "./support/domain-setup.ts";
import { prepared, preparedService } from "./support/prepared-runner.ts";
import {
  agentBlock,
  allTurnsEnd,
  blockExit,
  connection,
  countedInspections,
  flowInput,
  handoffFlow,
  heldWorkerRename,
  holdGroupReads,
  holdNextGroupWrite,
  movedBeforeNextRenameDispatch,
  refuseGroupWritesAfterDispatch,
  withdrawnInNextGroupWriteFence,
  withdrawnInNextRenameFence,
  launchedWorkers,
  resultReleasedToSecondWorker,
  collidingEntryFlow,
  loopConditionFlow,
  observeFor,
  resultReported,
  resultReleasedToSameWorker,
  settled,
  workerAtWork,
  workerHandle,
} from "./support/scenarios.ts";
import { ending, placingGraph, reviewPanelGraph, savedFlow, toEnding } from "./support/subflow.ts";
import { groupAssignmentRefusals } from "./support/worker-thread-wire.ts";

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

it("keeps the existing group and restores the full title through a Run rename when Labs is disabled before rename and settlement", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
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
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Flat list"));
  await f.awaitWorkerTitles();
  await resultReported(world, worker);
  allTurnsEnd(world, worker);
  await settled(world, worker);

  // Assert
  expect(reads).toEqual([]);
  expect(t3.threads.groups.get(worker.threadId)).toEqual(original);
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    compactTitle,
    fullTitle("Flat list"),
  ]);
  expect(t3.threads.launchCalls).toBe(1);
});

const fullTitle = (title = "Improve search") => `EASEL-1 Entry worker · ${title}`;
const compactTitle = "Entry worker · EASEL-1";

async function compactWorkerAfterLabsDisabled(c: TestContext) {
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await f.awaitWorkerTitles();
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  return { f, t3, worker };
}

it("leaves a compact Worker title alone when Labs is disabled without a Run title change", async (c) => {
  // Arrange
  const { f, t3, worker } = await compactWorkerAfterLabsDisabled(c);

  // Act
  assertOk(await f.reconcileRuns());
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
});

it("never compacts a restored Worker again when grouping returns", async (c) => {
  // Arrange
  const { f, t3, worker } = await compactWorkerAfterLabsDisabled(c);
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Flat list"));
  t3.contract.support.threadGroups = true;
  assertOk(await f.recheckConnection());

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Grouped again" }));
  assertOk(await f.reconcileRuns());

  // Assert
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Grouped again"));
  await f.awaitWorkerTitles();
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    compactTitle,
    fullTitle("Flat list"),
    fullTitle("Grouped again"),
  ]);
  expect(t3.threads.groups.get(worker.threadId)?.name).toBe("EASEL-1 · Grouped again");
});

it("never restores a Worker the user moved out of the Run group", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await f.awaitWorkerTitles();
  movedToPersonal(t3.threads, worker.threadId);
  const reads = countedGroupReads(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "Noticed the move" }));
  await expect.poll(reads).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
});

it("a compact rename acknowledged after grouping disappeared cannot win over the restored full title", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const release = t3.threads.holdRenameReply();
  const compact = t3.threads.nextRename();
  const worker = await workerAtWork(world, input);
  expect(await compact).toMatchObject({ title: compactTitle });
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  let inspections = 0;
  t3.contract.beforeInspection = () => {
    inspections++;
  };
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await expect.poll(() => inspections).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Act
  release();

  // Assert
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Flat list"));
  await f.awaitWorkerTitles();
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    compactTitle,
    fullTitle("Flat list"),
  ]);
});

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

function recordedGroupWrites(threads: ControlledThreads) {
  const names: string[] = [];
  const write = threads.setGroup.bind(threads);
  threads.setGroup = async (target, id, group) => {
    names.push(group.name);
    await write(target, id, group);
  };
  return names;
}

function firstGroupReadUnanswered(threads: ControlledThreads) {
  const read = threads.readGroup.bind(threads);
  let reads = 0;
  threads.readGroup = (target, id) => (reads++ ? read(target, id) : new Promise<never>(() => {}));
  return () => reads;
}

function countedGroupReads(threads: ControlledThreads) {
  const read = threads.readGroup.bind(threads);
  let reads = 0;
  threads.readGroup = (target, id) => {
    reads++;
    return read(target, id);
  };
  return () => reads;
}

function heldAssignment(threads: ControlledThreads) {
  let assign = () => {};
  const assigned = new Promise<void>((resolve) => {
    assign = resolve;
  });
  const write = threads.setGroup.bind(threads);
  threads.setGroup = async (target, id, group) => {
    await assigned;
    await write(target, id, group);
  };
  return assign;
}

async function groupChangedBeforeShortening(
  c: TestContext,
  change: (threads: ControlledThreads, threadId: string) => void,
  { fromRead = 1 } = {},
) {
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const read = t3.threads.readGroup.bind(t3.threads);
  const writes = recordedGroupWrites(t3.threads);
  let reads = 0;
  t3.threads.readGroup = async (target, id) => {
    if (reads++ >= fromRead) change(t3.threads, id);
    return read(target, id);
  };
  const worker = await workerAtWork(world, input);
  await expect.poll(() => reads).toBeGreaterThan(fromRead);
  await f.awaitWorkerTitles();
  return { f, t3, worker, writes, reads: () => reads };
}

const movedToPersonal = (threads: ControlledThreads, id: string) =>
  threads.groups.set(id, { id: "personal", name: "Mine" });

it.for([
  { when: "between assignment and confirmation", fromRead: 0 },
  { when: "between confirmation and shortening", fromRead: 1 },
])(
  "a Worker moved out of its group $when keeps its title and location through a Run rename",
  async ({ fromRead }, c) => {
    // Arrange
    const { f, t3, worker, writes, reads } = await groupChangedBeforeShortening(
      c,
      movedToPersonal,
      { fromRead },
    );
    const before = reads();

    // Act
    assertOk(await f.renameRun(worker.runId, { title: "Later" }));

    // Assert
    await expect.poll(reads).toBeGreaterThan(before);
    await f.awaitWorkerTitles();
    expect(t3.threads.renames).toEqual([]);
    expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
    expect(writes).toEqual(["EASEL-1 · Improve search"]);
    expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
  },
);

it("keeps the full title following Run renames when the group is unreadable before shortening", async (c) => {
  // Arrange
  const { f, t3, worker, writes } = await groupChangedBeforeShortening(c, () => {
    throw Error("Read failed");
  });

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));

  // Assert
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Later"));
  await f.awaitWorkerTitles();
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([fullTitle("Later")]);
  expect(writes).toEqual(["EASEL-1 · Improve search"]);
  expect(t3.threads.groups.get(worker.threadId)).toEqual({
    id: worker.runId,
    name: "EASEL-1 · Improve search",
  });
});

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
  const assign = heldAssignment(t3.threads);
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

it("archiving a Run while its Worker's group assignment waits for dispatch writes no group and leaves the Worker title alone", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const assignment = holdNextGroupWrite(t3.threads);
  const worker = await workerAtWork(world, input);
  await assignment.reached;
  assertOk(await f.archiveRun(worker.runId));

  // Act
  assignment.release();
  await assignment.finished;

  // Assert
  await f.awaitWorkerTitles();
  expect(t3.threads.groups.size).toBe(0);
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
});

it("archiving a Run while its compact Worker's group header update waits for dispatch keeps the old header", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  const header = holdNextGroupWrite(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "Renamed" }));
  await header.reached;
  assertOk(await f.archiveRun(worker.runId));

  // Act
  header.release();
  await header.finished;

  // Assert
  await f.awaitWorkerTitles();
  expect(t3.threads.groups.get(worker.threadId)).toEqual({
    id: worker.runId,
    name: "EASEL-1 · Improve search",
  });
});

it.for([{ resend: false }, { resend: true }])(
  "a Worker moved out of its Run group before its compact rename is authorized (resend: $resend) keeps its full title",
  async ({ resend }, c) => {
    // Arrange
    const { f, t3, world, input } = await prepared(c);
    t3.contract.support.threadGroups = true;
    movedBeforeNextRenameDispatch(t3.threads, { resend });
    const worker = await workerAtWork(world, input);
    await expect
      .poll(() => t3.threads.groups.get(worker.threadId))
      .toEqual({ id: "personal", name: "Mine" });
    await f.awaitWorkerTitles();

    // Act
    assertOk(await f.renameRun(worker.runId, { title: "Noticed the move" }));
    await f.awaitWorkerTitles();

    // Assert
    expect(t3.threads.renames).toEqual([]);
    expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
    expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
  },
);

it("a Subflow Worker moved out of its Run group before its compact rename is authorized keeps its launch title", async (c) => {
  // Arrange
  const fixture = await placedReviewer(c, true);
  const { f, t3 } = fixture;
  movedBeforeNextRenameDispatch(t3.threads);
  const worker = await launchedReviewer(fixture);
  await expect
    .poll(() => t3.threads.groups.get(worker.threadId))
    .toEqual({ id: "personal", name: "Mine" });
  await f.awaitWorkerTitles();

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Noticed the move" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(worker.launchTitle);
  expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
});

it("a Worker moved out of its Run group while its compact rename reply is pending is not restored after grouping disappears", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const release = t3.threads.holdRenameReply();
  const compact = t3.threads.nextRename();
  const worker = await workerAtWork(world, input);
  expect(await compact).toMatchObject({ title: compactTitle });
  movedToPersonal(t3.threads, worker.threadId);
  release();
  await f.awaitWorkerTitles();
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  let inspections = 0;
  t3.contract.beforeInspection = () => {
    inspections++;
  };

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await expect.poll(() => inspections).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
});

it("a restored Worker the user moved out of its Run group after grouping returned stops following Run renames", async (c) => {
  // Arrange
  const { f, t3, worker } = await compactWorkerAfterLabsDisabled(c);
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Flat list"));
  await f.awaitWorkerTitles();
  t3.contract.support.threadGroups = true;
  assertOk(await f.recheckConnection());
  movedToPersonal(t3.threads, worker.threadId);
  const reads = holdGroupReads(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "Moved away" }));
  await reads.reached;
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Act
  reads.release();
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    compactTitle,
    fullTitle("Flat list"),
  ]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Flat list"));
  expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
});

it.effect(
  "a refused restoration retried after the user moved the Worker out of its returned Run group is not sent",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c);
      const { t3 } = f;
      t3.contract.support.threadGroups = true;
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      yield* Effect.promise(() =>
        expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle),
      );
      yield* f.factory.awaitWorkerTitles();
      t3.contract.support.threadGroups = false;
      assert((yield* f.factory.recheckConnection()).ok);
      t3.threads.refusedRenameTitles.add(fullTitle("Flat list"));
      const refused = t3.threads.nextRename();
      assert((yield* f.factory.renameRun(worker.runId, { title: "Flat list" })).ok);
      expect(yield* Effect.promise(() => refused)).toMatchObject({ title: fullTitle("Flat list") });
      yield* f.factory.awaitWorkerTitles();
      t3.contract.support.threadGroups = true;
      assert((yield* f.factory.recheckConnection()).ok);
      movedToPersonal(t3.threads, worker.threadId);
      t3.threads.refusedRenameTitles.clear();

      // Act
      yield* TestClock.adjust(60_000);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();

      // Assert
      expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
        compactTitle,
        fullTitle("Flat list"),
      ]);
      expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
      expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
    }),
);

it("a restart before a Run rename reached its group renames the group header of a compact Worker", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await fixture.f.awaitWorkerTitles();
  const read = t3.threads.readGroup.bind(t3.threads);
  let reached = () => {};
  const unanswered = new Promise<void>((resolve) => (reached = resolve));
  t3.threads.readGroup = () => {
    reached();
    return new Promise<never>(() => {});
  };
  assertOk(await fixture.f.renameRun(worker.runId, { title: "Later" }));
  await unanswered;
  await fixture.f.close();
  t3.threads.readGroup = read;

  // Act
  await fixture.reopen();

  // Assert
  await expect
    .poll(() => t3.threads.groups.get(worker.threadId))
    .toEqual({ id: worker.runId, name: "EASEL-1 · Later" });
  await fixture.f.awaitWorkerTitles();
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
});

it("a restart before a Run rename was checked against vanished grouping restores the full Worker title", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await fixture.f.awaitWorkerTitles();
  t3.contract.support.threadGroups = false;
  assertOk(await fixture.f.recheckConnection());
  const snapshot = `${fixture.h.databasePath}.at-rename`;
  let inspected = () => {};
  const atInspection = new Promise<void>((resolve) => (inspected = resolve));
  t3.contract.beforeInspection = () => {
    delete t3.contract.beforeInspection;
    const database = new DatabaseSync(fixture.h.databasePath);
    database.prepare("VACUUM INTO ?").run(snapshot);
    database.close();
    t3.contract.support.rename = false;
    inspected();
  };
  assertOk(await fixture.f.renameRun(worker.runId, { title: "Flat list" }));
  await atInspection;
  await fixture.f.awaitWorkerTitles();
  await fixture.f.close();
  await copyFile(snapshot, fixture.h.databasePath);
  t3.contract.support.rename = true;

  // Act
  await fixture.reopen();

  // Assert
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Flat list"));
  await fixture.f.awaitWorkerTitles();
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    compactTitle,
    fullTitle("Flat list"),
  ]);
});

function archiveBehindWorkerBind(databasePath: string) {
  const database = new DatabaseSync(databasePath);
  database.exec(`CREATE TRIGGER archive_behind_worker_bind AFTER INSERT ON run_executions
    BEGIN UPDATE runs SET archived_at='2026-11-07T08:00:30.000Z' WHERE id=NEW.run_id; END`);
  database.close();
}

it("a Run archived right behind its Worker's bind gets no group assignment from the queued dispatch", async (c) => {
  // Arrange
  const { h, f, t3, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  archiveBehindWorkerBind(h.databasePath);
  const writes = recordedGroupWrites(t3.threads);

  // Act
  const started = assertOk(await f.startRun(input));
  await expect
    .poll(async () => assertOk(await f.getRun(started.id)).blocks.some((block) => block.threadId))
    .toBe(true);
  await f.awaitWorkerTitles();
  await new Promise((resolve) => setTimeout(resolve, 50));

  // Assert
  expect(writes).toEqual([]);
  expect(t3.threads.groups.size).toBe(0);
  expect(t3.threads.renames).toEqual([]);
});

function renameBehindWorkerBind(databasePath: string, title: string) {
  const database = new DatabaseSync(databasePath);
  database.exec(`CREATE TRIGGER rename_behind_worker_bind AFTER INSERT ON run_executions
    BEGIN UPDATE runs SET title='${title}' WHERE id=NEW.run_id; END`);
  database.close();
}

it("a Run renamed right behind its Worker's bind gets the current title as its first group name", async (c) => {
  // Arrange
  const { h, f, t3, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  renameBehindWorkerBind(h.databasePath, "Latest");
  const writes = recordedGroupWrites(t3.threads);

  // Act
  const started = assertOk(await f.startRun(input));
  await expect
    .poll(async () => assertOk(await f.getRun(started.id)).blocks.some((block) => block.threadId))
    .toBe(true);
  await f.awaitWorkerTitles();

  // Assert
  await expect
    .poll(() => [...t3.threads.groups.values()])
    .toEqual([{ id: started.id, name: "EASEL-1 · Latest" }]);
  expect(writes).toEqual(["EASEL-1 · Latest"]);
});

it("a group sync that read the Worker's group before Archive writes no group name afterwards", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await f.awaitWorkerTitles();
  const writes = recordedGroupWrites(t3.threads);
  const read = holdGroupReads(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));
  await read.reached;
  assertOk(await f.archiveRun(worker.runId));

  // Act
  read.release();
  await read.answered;
  await new Promise((resolve) => setTimeout(resolve, 50));

  // Assert
  expect(writes).toEqual([]);
  expect(t3.threads.groups.get(worker.threadId)).toEqual({
    id: worker.runId,
    name: "EASEL-1 · Improve search",
  });
});

it.effect(
  "a refused compact rename lets the full title follow a Run rename and retries the compact title with backoff",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c);
      const { t3 } = f;
      t3.contract.support.threadGroups = true;
      t3.threads.refusedRenameTitles.add(compactTitle);
      const refused = t3.threads.nextRename();
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      expect(yield* Effect.promise(() => refused)).toMatchObject({ title: compactTitle });
      yield* f.factory.awaitWorkerTitles();

      // Act
      assert((yield* f.factory.renameRun(worker.runId, { title: "Later" })).ok);

      // Assert
      yield* f.factory.awaitWorkerTitles();
      expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Later"));
      yield* TestClock.adjust(999);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();
      const beforeBackoff = t3.threads.renames.length;
      t3.threads.refusedRenameTitles.clear();
      yield* TestClock.adjust(1);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();
      expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
      const [first, full, ...retries] = t3.threads.renames;
      expect([first?.title, full?.title]).toEqual([compactTitle, fullTitle("Later")]);
      expect(retries.map((rename) => rename.title)).toEqual([compactTitle, compactTitle]);
      expect(beforeBackoff).toBe(3);
      expect(retries[1]?.clientRequestId).toBe(retries[0]?.clientRequestId);
      expect(new Set([first, full, retries[0]].map((rename) => rename?.clientRequestId)).size).toBe(
        3,
      );
    }),
);

it.effect(
  "a Worker moved out of its group while its compact rename is refused gets no rename afterwards",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c);
      const { t3 } = f;
      t3.contract.support.threadGroups = true;
      t3.threads.refusedRenameTitles.add(compactTitle);
      const refused = t3.threads.nextRename();
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      yield* Effect.promise(() => refused);
      yield* f.factory.awaitWorkerTitles();
      movedToPersonal(t3.threads, worker.threadId);
      t3.threads.refusedRenameTitles.clear();

      // Act
      assert((yield* f.factory.renameRun(worker.runId, { title: "Later" })).ok);

      // Assert
      yield* f.factory.awaitWorkerTitles();
      yield* TestClock.adjust(60_000);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();
      expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
      expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
      expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
    }),
);

it("a restart between group assignment and its confirming read compacts the Worker without regrouping it", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  const writes = recordedGroupWrites(t3.threads);
  const reads = firstGroupReadUnanswered(t3.threads);
  const worker = await workerAtWork(world, input);
  await expect.poll(reads).toBe(1);

  // Act
  await fixture.reopen();

  // Assert
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await fixture.f.awaitWorkerTitles();
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
  expect(writes).toEqual(["EASEL-1 · Improve search"]);
  expect(t3.threads.groups.get(worker.threadId)).toEqual({
    id: worker.runId,
    name: "EASEL-1 · Improve search",
  });
});

it("a restart while the compact rename waits behind an unacknowledged full title sends both once, in order", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  const assign = heldAssignment(t3.threads);
  const worker = await workerAtWork(world, input);
  const { sent } = await heldWorkerRename(world, worker.runId, "Later");
  assign();
  await expect
    .poll(() => t3.threads.groups.get(worker.threadId))
    .toEqual({ id: worker.runId, name: "EASEL-1 · Later" });

  // Act
  await fixture.reopen();

  // Assert
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await fixture.f.awaitWorkerTitles();
  const [first, retried, compact, ...rest] = t3.threads.renames;
  expect([first, retried]).toEqual([sent, sent]);
  expect(compact).toMatchObject({ title: compactTitle });
  expect(compact?.clientRequestId).not.toBe(sent.clientRequestId);
  expect(rest).toEqual([]);
  expect(t3.threads.launchCalls).toBe(1);
});

it("a compact rename acknowledged after a Run rename keeps the compact title without renaming back", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const release = t3.threads.holdRenameReply();
  const compact = t3.threads.nextRename();
  const worker = await workerAtWork(world, input);
  expect(await compact).toMatchObject({ title: compactTitle });
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));
  await expect.poll(() => t3.threads.groups.get(worker.threadId)?.name).toBe("EASEL-1 · Later");

  // Act
  release();

  // Assert
  await f.awaitWorkerTitles();
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
});

it("a Run renamed back before its full title is sent goes straight to the compact title", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const assign = heldAssignment(t3.threads);
  const worker = await workerAtWork(world, input);
  let send = () => {};
  const sending = new Promise<void>((resolve) => {
    send = resolve;
  });
  let claimed = false;
  t3.threads.beforeRename = async () => {
    claimed = true;
    await sending;
  };
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));
  await expect.poll(() => claimed).toBe(true);
  assign();
  await expect.poll(() => t3.threads.groups.get(worker.threadId)?.name).toBe("EASEL-1 · Later");

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Improve search" }));
  delete t3.threads.beforeRename;
  send();

  // Assert
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await f.awaitWorkerTitles();
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
});

const skippableReviewer = (agentId: string) => ({
  flowInput: flowInput("reviewer"),
  blocks: [
    agentBlock(
      "reviewer",
      "Reviewer",
      agentId,
      { x: 200, y: 0 },
      [],
      [blockExit("skip", "Skip", "Finish without a return")],
    ),
  ],
  connections: [toEnding("reviewer", "done", "done")],
  finish: { position: { x: 400, y: 0 }, endings: [ending("done", "Done")] },
});

const subflowWorkers = (run: {
  blocks: readonly { invocationId?: string | null; threadId?: string | null; blockId: string }[];
}) => run.blocks.filter((block) => block.invocationId && block.threadId);

it("numbers two invocations of one Subflow placement in their compact Worker titles", async (c) => {
  // Arrange
  const { f, t3, world, input, agent } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const child = await savedFlow(f, { name: "Review", graph: skippableReviewer(agent.id) });
  const graph = placingGraph(child.id);
  const parent = await savedFlow(f, {
    name: "Serial",
    graph: {
      ...graph,
      flowInput: flowInput("first", "second"),
      blocks: [
        agentBlock("first", "First", agent.id),
        agentBlock("second", "Second", agent.id),
        ...graph.blocks,
      ],
      connections: [
        connection("first", "done", "inner-0"),
        connection("second", "done", "inner-0"),
        toEnding("inner-0", "done", "done"),
      ],
    },
  });
  const started = assertOk(await f.startRun({ ...input, flowId: parent.id }));
  const {
    workers: [first, second],
  } = await launchedWorkers(world, started.id);
  await resultReported(world, first!, { message: "One" });
  const active = await observeFor(
    "first invocation worker",
    world,
    started.id,
    (run) => subflowWorkers(run).length === 1,
  );
  const firstReviewer = workerHandle(world, active, subflowWorkers(active)[0]!.blockId);
  await world.t3.threads.recordLaunchedThread(firstReviewer.threadId);
  await resultReported(world, second!, { message: "Two" });

  // Act
  await resultReported(world, firstReviewer, { exit: "Skip" });
  const next = await observeFor(
    "second invocation worker",
    world,
    started.id,
    (run) =>
      run.subflows?.[0]?.defaultInvocation?.number === 2 &&
      subflowWorkers(run).some((block) => block.threadId !== firstReviewer.threadId),
  );

  // Assert
  const secondReviewer = subflowWorkers(next).find(
    (block) => block.threadId !== firstReviewer.threadId,
  )!;
  await expect
    .poll(() => t3.threads.threadTitle(firstReviewer.threadId))
    .toBe("Reviewer · EASEL-1 · Inner 0 #1");
  await expect
    .poll(() => t3.threads.threadTitle(secondReviewer.threadId!))
    .toBe("Reviewer · EASEL-1 · Inner 0 #2");
});

it("keeps compact Worker titles of nested Subflows unique across the Run", async (c) => {
  // Arrange
  const { f, t3, world, input, agent } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const leaf = await savedFlow(f, { name: "Leaf", graph: skippableReviewer(agent.id) });
  const middle = placingGraph(leaf.id);
  const outer = await savedFlow(f, {
    name: "Outer",
    graph: {
      ...middle,
      flowInput: flowInput("prep", "inner-0"),
      blocks: [agentBlock("prep", "Prep", agent.id), ...middle.blocks],
      connections: [toEnding("prep", "done", "done"), toEnding("inner-0", "done", "done")],
    },
  });
  const parent = await savedFlow(f, { name: "Nested", graph: placingGraph(outer.id) });

  // Act
  const started = assertOk(await f.startRun({ ...input, flowId: parent.id }));
  const run = await observeFor(
    "nested workers",
    world,
    started.id,
    (detail) => subflowWorkers(detail).length === 2,
  );

  // Assert
  const titles = () =>
    subflowWorkers(run).map((block) => t3.threads.threadTitle(block.threadId!) ?? "");
  await expect
    .poll(() => titles().sort((a, b) => a.localeCompare(b)))
    .toEqual(["Prep · EASEL-1 · Inner 0 #1", "Reviewer · EASEL-1 · Inner 0 #2"]);
});

async function placedReviewer(c: TestContext, grouped: boolean) {
  const fixture = await prepared(c);
  fixture.t3.contract.support.threadGroups = grouped;
  const child = await savedFlow(fixture.f, {
    name: "Review",
    graph: skippableReviewer(fixture.agent.id),
  });
  const parent = await savedFlow(fixture.f, { name: "Placed", graph: placingGraph(child.id) });
  return { ...fixture, parent };
}

async function launchedReviewer({
  f,
  world,
  input,
  parent,
  t3,
}: Awaited<ReturnType<typeof placedReviewer>>) {
  const started = assertOk(await f.startRun({ ...input, flowId: parent.id }));
  const run = await observeFor(
    "placed Worker",
    world,
    started.id,
    (detail) => subflowWorkers(detail).length === 1,
  );
  const workerBlock = subflowWorkers(run)[0]!;
  const threadId = workerBlock.threadId!;
  await f.awaitWorkerTitles();
  return {
    runId: started.id,
    blockId: workerBlock.blockId,
    threadId,
    launchTitle: t3.threads.threadTitle(threadId),
  };
}

it("an ungrouped Subflow Worker follows Run renames with a full title keeping its blockId suffix within 200 code points", async (c) => {
  // Arrange
  const fixture = await placedReviewer(c, false);
  const { f, t3 } = fixture;
  const worker = await launchedReviewer(fixture);
  const longTitle = "x".repeat(250);

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Renamed" }));
  await expect
    .poll(() => t3.threads.threadTitle(worker.threadId))
    .toBe(`EASEL-1 Reviewer · Renamed · ${worker.blockId}`);
  assertOk(await f.renameRun(worker.runId, { title: longTitle }));
  await f.awaitWorkerTitles();

  // Assert
  const finalTitle = t3.threads.threadTitle(worker.threadId)!;
  expect(finalTitle.endsWith(` · ${worker.blockId}`)).toBe(true);
  expect(Array.from(finalTitle).length).toBeLessThanOrEqual(200);
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    `EASEL-1 Reviewer · Renamed · ${worker.blockId}`,
    finalTitle,
  ]);
});

it("a Subflow Worker the user moved out of its Run group keeps its title and location", async (c) => {
  // Arrange
  const fixture = await placedReviewer(c, true);
  const { f, t3 } = fixture;
  const read = t3.threads.readGroup.bind(t3.threads);
  t3.threads.readGroup = async (target, id) => {
    t3.threads.groups.set(id, { id: "personal", name: "Mine" });
    return read(target, id);
  };
  const writes = recordedGroupWrites(t3.threads);
  const worker = await launchedReviewer(fixture);

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Renamed" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.threadTitle(worker.threadId)).toBe(worker.launchTitle);
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
  expect(writes).toHaveLength(1);
});

it("compacts a Worker whose compact rename was never sent once grouping returns after it disappeared", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const assign = heldAssignment(t3.threads);
  const reads = countedGroupReads(t3.threads);
  const worker = await workerAtWork(world, input);
  const { release } = await heldWorkerRename(world, worker.runId, "Full rename");
  assign();
  await expect.poll(reads).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  release();
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Flat list"));
  t3.contract.support.threadGroups = true;
  assertOk(await f.recheckConnection());

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Grouped again" }));

  // Assert
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await f.awaitWorkerTitles();
});

it("restores a compact Subflow Worker on the next Run rename after grouping disappears and does not re-compact when grouping returns", async (c) => {
  // Arrange
  const fixture = await placedReviewer(c, true);
  const { f, t3 } = fixture;
  const worker = await launchedReviewer(fixture);
  const compact = "Reviewer · EASEL-1 · Inner 0 #1";
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compact);
  await f.awaitWorkerTitles();
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  await f.awaitWorkerTitles();
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compact);

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await expect
    .poll(() => t3.threads.threadTitle(worker.threadId))
    .toBe(`EASEL-1 Reviewer · Flat list · ${worker.blockId}`);
  assertOk(await f.renameRun(worker.runId, { title: "Follow up" }));
  await expect
    .poll(() => t3.threads.threadTitle(worker.threadId))
    .toBe(`EASEL-1 Reviewer · Follow up · ${worker.blockId}`);
  t3.contract.support.threadGroups = true;
  assertOk(await f.recheckConnection());
  assertOk(await f.renameRun(worker.runId, { title: "Grouped again" }));
  await expect
    .poll(() => t3.threads.threadTitle(worker.threadId))
    .toBe(`EASEL-1 Reviewer · Grouped again · ${worker.blockId}`);
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    compact,
    `EASEL-1 Reviewer · Flat list · ${worker.blockId}`,
    `EASEL-1 Reviewer · Follow up · ${worker.blockId}`,
    `EASEL-1 Reviewer · Grouped again · ${worker.blockId}`,
  ]);
});

function sortedThreadTitles(
  t3: Awaited<ReturnType<typeof prepared>>["t3"],
  workers: readonly { threadId?: string | null }[],
) {
  return workers
    .map((worker) => t3.threads.threadTitle(worker.threadId!) ?? "")
    .sort((a, b) => a.localeCompare(b));
}

function expectedNestedTitles(
  runNumber: number,
  title: string,
  workers: readonly { blockId: string; threadId?: string | null }[],
  t3: Awaited<ReturnType<typeof prepared>>["t3"],
) {
  return workers
    .map((worker) => {
      const current = t3.threads.threadTitle(worker.threadId!) ?? "";
      const label = current.includes("Prep") ? "Prep" : "Reviewer";
      return `EASEL-${runNumber} ${label} · ${title} · ${worker.blockId}`;
    })
    .sort((a, b) => a.localeCompare(b));
}

function markBindingLegacy(databasePath: string, threadId: string) {
  const database = new DatabaseSync(databasePath);
  try {
    database
      .prepare(
        "UPDATE run_thread_bindings SET title_naming='legacy', title_acknowledged=NULL, title_synced_revision=NULL WHERE thread_id=?",
      )
      .run(threadId);
  } finally {
    database.close();
  }
}

it("nested Subflow Workers follow Run renames when ungrouped and restore from compact titles when grouping disappears", async (c) => {
  // Arrange
  const { f, t3, world, input, agent } = await prepared(c);
  const leaf = await savedFlow(f, { name: "Leaf", graph: skippableReviewer(agent.id) });
  const middle = placingGraph(leaf.id);
  const outer = await savedFlow(f, {
    name: "Outer",
    graph: {
      ...middle,
      flowInput: flowInput("prep", "inner-0"),
      blocks: [agentBlock("prep", "Prep", agent.id), ...middle.blocks],
      connections: [toEnding("prep", "done", "done"), toEnding("inner-0", "done", "done")],
    },
  });
  const parent = await savedFlow(f, { name: "Nested", graph: placingGraph(outer.id) });
  t3.contract.support.threadGroups = false;
  const ungroupedStart = assertOk(await f.startRun({ ...input, flowId: parent.id }));
  const ungroupedRun = await observeFor(
    "ungrouped nested workers",
    world,
    ungroupedStart.id,
    (detail) => subflowWorkers(detail).length === 2,
  );
  await f.awaitWorkerTitles();
  const ungroupedWorkers = subflowWorkers(ungroupedRun);
  const expectedUngrouped = expectedNestedTitles(1, "Renamed nested", ungroupedWorkers, t3);

  t3.contract.support.threadGroups = true;
  assertOk(await f.recheckConnection());
  const groupedStart = assertOk(
    await f.startRun({ ...input, flowId: parent.id, requestId: "grouped-nested" }),
  );
  const groupedRun = await observeFor(
    "grouped nested workers",
    world,
    groupedStart.id,
    (detail) => subflowWorkers(detail).length === 2,
  );
  const groupedWorkers = subflowWorkers(groupedRun);
  await expect
    .poll(() => sortedThreadTitles(t3, groupedWorkers))
    .toEqual(["Prep · EASEL-2 · Inner 0 #1", "Reviewer · EASEL-2 · Inner 0 #2"]);
  await f.awaitWorkerTitles();
  const expectedFlat = expectedNestedTitles(2, "Nested flat", groupedWorkers, t3);
  const expectedStaysFull = expectedNestedTitles(2, "Nested stays full", groupedWorkers, t3);

  // Act
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  assertOk(await f.renameRun(ungroupedStart.id, { title: "Renamed nested" }));
  assertOk(await f.renameRun(groupedStart.id, { title: "Nested flat" }));
  await expect.poll(() => sortedThreadTitles(t3, ungroupedWorkers)).toEqual(expectedUngrouped);
  await expect.poll(() => sortedThreadTitles(t3, groupedWorkers)).toEqual(expectedFlat);
  await f.awaitWorkerTitles();
  t3.contract.support.threadGroups = true;
  assertOk(await f.recheckConnection());
  assertOk(await f.renameRun(groupedStart.id, { title: "Nested stays full" }));
  await expect.poll(() => sortedThreadTitles(t3, groupedWorkers)).toEqual(expectedStaysFull);
  await f.awaitWorkerTitles();

  // Assert
  expect(sortedThreadTitles(t3, ungroupedWorkers)).toEqual(expectedUngrouped);
  expect(sortedThreadTitles(t3, groupedWorkers)).toEqual(expectedStaysFull);
});

it("a compact Subflow Worker the user moved out of its Run group is not restored when grouping disappears", async (c) => {
  // Arrange
  const fixture = await placedReviewer(c, true);
  const { f, t3 } = fixture;
  const worker = await launchedReviewer(fixture);
  const compact = "Reviewer · EASEL-1 · Inner 0 #1";
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compact);
  await f.awaitWorkerTitles();
  movedToPersonal(t3.threads, worker.threadId);
  const reads = countedGroupReads(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "Observe move" }));
  await expect.poll(reads).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Act
  t3.contract.support.threadGroups = false;
  assertOk(await f.recheckConnection());
  assertOk(await f.renameRun(worker.runId, { title: "After grouping lost" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compact);
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compact]);
});

it.effect(
  "a Subflow Worker full-title rename retries after backoff with the same request id and gives a later rename a new one",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const service = yield* preparedService(c);
      const { factory, t3, world, input, agent } = service;
      t3.contract.support.threadGroups = false;
      const child = yield* Effect.promise(() =>
        savedFlow(world.factory, { name: "Review", graph: skippableReviewer(agent.id) }),
      );
      const parent = yield* Effect.promise(() =>
        savedFlow(world.factory, { name: "Placed", graph: placingGraph(child.id) }),
      );
      const started = assertOk(yield* factory.startRun({ ...input, flowId: parent.id }));
      const run = yield* Effect.promise(() =>
        observeFor(
          "placed Worker",
          world,
          started.id,
          (detail) => subflowWorkers(detail).length === 1,
        ),
      );
      const worker = subflowWorkers(run)[0]!;
      yield* factory.awaitWorkerTitles();
      const firstTarget = `EASEL-1 Reviewer · Retry me · ${worker.blockId}`;
      const secondTarget = `EASEL-1 Reviewer · Next title · ${worker.blockId}`;
      t3.threads.refusedRenameTitles.add(firstTarget);

      // Act
      assert((yield* factory.renameRun(started.id, { title: "Retry me" })).ok);
      yield* factory.awaitWorkerTitles();
      yield* TestClock.adjust(999);
      yield* factory.reconcileRuns();
      yield* factory.awaitWorkerTitles();
      const attemptsBeforeBackoff = t3.threads.renames.length;
      t3.threads.refusedRenameTitles.clear();
      yield* TestClock.adjust(1);
      yield* factory.reconcileRuns();
      yield* factory.awaitWorkerTitles();
      assert((yield* factory.renameRun(started.id, { title: "Next title" })).ok);
      yield* factory.awaitWorkerTitles();

      // Assert
      expect(attemptsBeforeBackoff).toBe(1);
      expect(t3.threads.threadTitle(worker.threadId!)).toBe(secondTarget);
      const [firstAttempt, retryAttempt, nextRename] = t3.threads.renames;
      expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
        firstTarget,
        firstTarget,
        secondTarget,
      ]);
      expect(retryAttempt?.clientRequestId).toBe(firstAttempt?.clientRequestId);
      expect(nextRename?.clientRequestId).not.toBe(firstAttempt?.clientRequestId);
    }),
);

it("a restart with a Subflow Worker full-title rename in flight retries it with the same request id", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { f, t3, agent } = fixture;
  t3.contract.support.threadGroups = false;
  const child = await savedFlow(f, { name: "Review", graph: skippableReviewer(agent.id) });
  const parent = await savedFlow(f, { name: "Placed", graph: placingGraph(child.id) });
  const worker = await launchedReviewer({ ...fixture, parent });
  const expectedTitle = `EASEL-1 Reviewer · Restarted · ${worker.blockId}`;
  t3.threads.afterRename = () => new Promise<void>(() => {});
  const inflight = t3.threads.nextRename();
  assertOk(await f.renameRun(worker.runId, { title: "Restarted" }));
  const lost = await inflight;
  expect(lost.title).toBe(expectedTitle);
  delete t3.threads.afterRename;

  // Act
  const retried = t3.threads.nextRename();
  await fixture.reopen();

  // Assert
  expect(await retried).toEqual(lost);
  await fixture.f.awaitWorkerTitles();
  expect(t3.threads.threadTitle(worker.threadId)).toBe(expectedTitle);
});

it("a legacy Subflow Worker keeps its launch title and ignores Run renames", async (c) => {
  // Arrange
  const fixture = await placedReviewer(c, false);
  const { f, t3 } = fixture;
  const worker = await launchedReviewer(fixture);
  markBindingLegacy(fixture.h.databasePath, worker.threadId);

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Renamed" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.threadTitle(worker.threadId)).toBe(worker.launchTitle);
  expect(t3.threads.renames).toEqual([]);
});

function withdrawSupport(
  f: Awaited<ReturnType<typeof prepared>>["f"],
  t3: Awaited<ReturnType<typeof prepared>>["t3"],
  support: "threadGroups" | "rename",
) {
  return async () => {
    t3.contract.support[support] = false;
    assertOk(await f.recheckConnection());
  };
}

it.for([
  { support: "threadGroups", resend: false },
  { support: "threadGroups", resend: true },
  { support: "rename", resend: false },
  { support: "rename", resend: true },
] as const)(
  "a Worker whose $support support is withdrawn while its compact rename authorization reads its group (resend: $resend) keeps its full title",
  async ({ support, resend }, c) => {
    // Arrange
    const { f, t3, world, input } = await prepared(c);
    t3.contract.support.threadGroups = true;
    const withdrawn = withdrawnInNextRenameFence(t3.threads, withdrawSupport(f, t3, support), {
      resend,
    });

    // Act
    const worker = await workerAtWork(world, input);
    await withdrawn;
    await f.awaitWorkerTitles();

    // Assert
    expect(t3.threads.renames).toEqual([]);
    expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
    expect(t3.threads.groups.get(worker.threadId)).toEqual({
      id: worker.runId,
      name: "EASEL-1 · Improve search",
    });
  },
);

it("a Subflow Worker whose grouping is withdrawn while its compact rename authorization reads its group keeps its launch title", async (c) => {
  // Arrange
  const fixture = await placedReviewer(c, true);
  const { f, t3 } = fixture;
  const withdrawn = withdrawnInNextRenameFence(t3.threads, withdrawSupport(f, t3, "threadGroups"));

  // Act
  const worker = await launchedReviewer(fixture);
  await withdrawn;
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(worker.launchTitle);
});

it("a compact Worker's group header update is not written when grouping is withdrawn while its authorization reads the group", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await f.awaitWorkerTitles();
  const header = withdrawnInNextGroupWriteFence(t3.threads, withdrawSupport(f, t3, "threadGroups"));

  // Act
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));
  await header;
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.groups.get(worker.threadId)).toEqual({
    id: worker.runId,
    name: "EASEL-1 · Improve search",
  });
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
});

it("a Worker's group assignment waiting for dispatch is not written once grouping is withdrawn", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const assignment = holdNextGroupWrite(t3.threads);
  const worker = await workerAtWork(world, input);
  await assignment.reached;
  await withdrawSupport(f, t3, "threadGroups")();

  // Act
  assignment.release();
  await assignment.finished;
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.groups.size).toBe(0);
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
});

it.for(groupAssignmentRefusals)(
  "a Worker whose first group assignment T3 Code refuses $how keeps following Run renames with its full title after a restart",
  async ({ refuse }, c) => {
    // Arrange
    const fixture = await prepared(c);
    const { t3, world, input } = fixture;
    t3.contract.support.threadGroups = true;
    const refused = await refuse(c, t3.threads, () => true);
    const worker = await workerAtWork(world, input);
    await expect.poll(() => refused).toContain(worker.threadId);
    const reads = countedGroupReads(t3.threads);
    await fixture.reopen();
    await fixture.f.reconcileRuns();
    await expect.poll(reads).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Act
    assertOk(await fixture.f.renameRun(worker.runId, { title: "Later" }));

    // Assert
    await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Later"));
    await fixture.f.awaitWorkerTitles();
    expect(t3.threads.renames.map((rename) => rename.title)).toEqual([fullTitle("Later")]);
    expect(t3.threads.groups.size).toBe(0);
  },
);

it.for(groupAssignmentRefusals)(
  "a Worker whose first group assignment T3 Code refused $how joins its Run group on the next Run title change",
  async ({ refuse }, c) => {
    // Arrange
    const { f, t3, world, input } = await prepared(c);
    t3.contract.support.threadGroups = true;
    let refusing = true;
    const refused = await refuse(c, t3.threads, () => refusing);
    const worker = await workerAtWork(world, input);
    await expect.poll(() => refused).toContain(worker.threadId);
    await f.awaitWorkerTitles();
    refusing = false;

    // Act
    assertOk(await f.renameRun(worker.runId, { title: "Later" }));

    // Assert
    await expect
      .poll(() => t3.threads.groups.get(worker.threadId))
      .toEqual({ id: worker.runId, name: "EASEL-1 · Later" });
    await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
    expect(refused).toEqual([worker.threadId]);
  },
);

function retriedAssignmentLostAfterApplying(threads: ControlledThreads) {
  const write = threads.setGroup.bind(threads);
  threads.setGroup = async (target, id, group) => {
    threads.setGroup = write;
    assert(await target.authorizeDispatch());
    await target.refuseDispatch();
    await write(target, id, group);
    throw new T3Failure("unavailable", "Lost response after remote acceptance");
  };
}

it("a Worker whose resent group assignment applied but lost its receipt is never regrouped after the user removed it", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  retriedAssignmentLostAfterApplying(t3.threads);
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.groups.get(worker.threadId)?.id).toBe(worker.runId);
  await fixture.f.awaitWorkerTitles();
  t3.threads.groups.delete(worker.threadId);
  const writes = recordedGroupWrites(t3.threads);
  const reads = countedGroupReads(t3.threads);
  await fixture.reopen();
  await fixture.f.reconcileRuns();
  await expect.poll(reads).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Act
  assertOk(await fixture.f.renameRun(worker.runId, { title: "Later" }));
  await expect.poll(reads).toBeGreaterThan(1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await fixture.f.awaitWorkerTitles();

  // Assert
  expect(writes).toEqual([]);
  expect(t3.threads.groups.get(worker.threadId)).toBeUndefined();
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
});

function refusedResendAfterApplying(threads: ControlledThreads) {
  const write = threads.setGroup.bind(threads);
  threads.setGroup = async (target, id, group) => {
    threads.setGroup = write;
    await write(target, id, group);
    assert(await target.authorizeDispatch());
    throw new T3Failure("refused", "T3 Code tool returned isError");
  };
}

function turnedAwayResendAfterApplying(threads: ControlledThreads) {
  const write = threads.setGroup.bind(threads);
  threads.setGroup = async (target, id, group) => {
    threads.setGroup = write;
    await write(target, id, group);
    assert(await target.authorizeDispatch());
    await target.refuseDispatch();
    throw new T3Failure("authorization-required", "The dispatch authorization has expired.");
  };
}

it.for([
  { how: "refused its resend", resend: refusedResendAfterApplying },
  { how: "turned its resend away", resend: turnedAwayResendAfterApplying },
])(
  "a Worker whose group assignment applied before T3 Code $how is never regrouped after the user removed it",
  async ({ resend }, c) => {
    // Arrange
    const fixture = await prepared(c);
    const { t3, world, input } = fixture;
    t3.contract.support.threadGroups = true;
    resend(t3.threads);
    const worker = await workerAtWork(world, input);
    await expect.poll(() => t3.threads.groups.get(worker.threadId)?.id).toBe(worker.runId);
    await fixture.f.awaitWorkerTitles();
    t3.threads.groups.delete(worker.threadId);
    const writes = recordedGroupWrites(t3.threads);
    const reads = countedGroupReads(t3.threads);
    await fixture.reopen();
    await fixture.f.reconcileRuns();
    await expect.poll(reads).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Act
    assertOk(await fixture.f.renameRun(worker.runId, { title: "Later" }));
    await expect.poll(reads).toBeGreaterThan(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await fixture.f.awaitWorkerTitles();

    // Assert
    expect(writes).toEqual([]);
    expect(t3.threads.groups.get(worker.threadId)).toBeUndefined();
    expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
  },
);

async function workerGroupingRefused(c: TestContext) {
  const fixture = await prepared(c);
  const { t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  let refusing = true;
  const refused = refuseGroupWritesAfterDispatch(t3.threads, () => refusing);
  const worker = await workerAtWork(world, input);
  await expect.poll(() => refused).toContain(worker.threadId);
  await fixture.f.awaitWorkerTitles();
  const accept = () => {
    refusing = false;
  };
  return { fixture, worker, refused, accept };
}

function renameHeldBeforeDispatch(threads: ControlledThreads, { resend = false } = {}) {
  let reach = () => {};
  const reached = new Promise<void>((resolve) => (reach = resolve));
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const rename = threads.renameThread.bind(threads);
  threads.renameThread = async (target, request) => {
    threads.renameThread = rename;
    try {
      if (resend) {
        if (!(await target.authorizeDispatch())) return { kind: "unavailable" };
        await target.refuseDispatch();
      }
      reach();
      await released;
      return await rename(target, request);
    } finally {
      finish();
    }
  };
  return { reached, release, finished };
}

async function joinedThenMovedOut(
  threads: ControlledThreads,
  reads: { release: () => void; counted: () => number },
  worker: { runId: string; threadId: string },
) {
  reads.release();
  await expect.poll(reads.counted).toBeGreaterThan(1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(threads.groups.get(worker.threadId)?.id).toBe(worker.runId);
  movedToPersonal(threads, worker.threadId);
}

function heldCountedGroupReads(threads: ControlledThreads) {
  const { release } = holdGroupReads(threads);
  return { release, counted: countedGroupReads(threads) };
}

it.for([{ resend: false }, { resend: true }])(
  "a Worker moved out of its Run group after a retried assignment joined it gets no full rename claimed before the join (resend: $resend)",
  async ({ resend }, c) => {
    // Arrange
    const { fixture, worker, accept } = await workerGroupingRefused(c);
    const { f, t3 } = fixture;
    accept();
    const reads = heldCountedGroupReads(t3.threads);
    const rename = renameHeldBeforeDispatch(t3.threads, { resend });
    assertOk(await f.renameRun(worker.runId, { title: "Later" }));
    await rename.reached;
    await joinedThenMovedOut(t3.threads, reads, worker);

    // Act
    rename.release();
    await f.awaitWorkerTitles();

    // Assert
    expect(t3.threads.renames).toEqual([]);
    expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
    expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
  },
);

it("a Worker moved out of its Run group after the assignment owed at a restart joined it gets no full rename resumed from before the restart", async (c) => {
  // Arrange
  const { fixture, worker, refused, accept } = await workerGroupingRefused(c);
  const { t3 } = fixture;
  t3.contract.support.rename = false;
  assertOk(await fixture.f.recheckConnection());
  assertOk(await fixture.f.renameRun(worker.runId, { title: "Later" }));
  await expect.poll(() => refused).toEqual([worker.threadId, worker.threadId]);
  await fixture.f.awaitWorkerTitles();
  await fixture.f.close();
  accept();
  t3.contract.support.rename = true;
  const reads = heldCountedGroupReads(t3.threads);
  const rename = renameHeldBeforeDispatch(t3.threads);
  await fixture.reopen();
  await fixture.f.reconcileRuns();
  await rename.reached;
  await joinedThenMovedOut(t3.threads, reads, worker);

  // Act
  rename.release();
  await fixture.f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
  expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
});

it("a Worker moved out of its Run group after a retried assignment joined it during its full rename is not renamed once grouping disappears", async (c) => {
  // Arrange
  const { fixture, worker, accept } = await workerGroupingRefused(c);
  const { f, t3, world } = fixture;
  accept();
  const reads = heldCountedGroupReads(t3.threads);
  const renamed = await heldWorkerRename(world, worker.runId, "Later");
  await joinedThenMovedOut(t3.threads, reads, worker);
  t3.contract.support.threadGroups = false;

  // Act
  renamed.release();
  await f.awaitWorkerTitles();
  assertOk(await f.recheckConnection());
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(renamed.sent).toMatchObject({ title: fullTitle("Later") });
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([fullTitle("Later")]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Later"));
  expect(t3.threads.groups.get(worker.threadId)).toEqual({ id: "personal", name: "Mine" });
});

type AssignmentReceipt = "delivered late" | "lost";

function assignmentReceiptHeldAfterApplying(threads: ControlledThreads) {
  let apply = () => {};
  const applied = new Promise<void>((resolve) => (apply = resolve));
  let answer = (_receipt: AssignmentReceipt) => {};
  const answered = new Promise<AssignmentReceipt>((resolve) => (answer = resolve));
  const write = threads.setGroup.bind(threads);
  threads.setGroup = async (target, id, group) => {
    threads.setGroup = write;
    await write(target, id, group);
    apply();
    if ((await answered) === "lost")
      throw new T3Failure("unavailable", "Lost response after remote acceptance");
  };
  return { applied, answer };
}

const personalGroup = { id: "personal", name: "Mine" };

function removedFromEveryGroup(threads: ControlledThreads, id: string) {
  threads.groups.delete(id);
}

const toPersonalGroup = {
  move: "to a personal group",
  moved: movedToPersonal,
  group: personalGroup,
} as const;
const outOfEveryGroup = {
  move: "out of every group",
  moved: removedFromEveryGroup,
  group: undefined,
} as const;

const movedWhileAssignmentReceiptOutstanding = [
  ...groupAssignmentRefusals.map((refusal) => ({ ...refusal, resend: false, ...toPersonalGroup })),
  ...groupAssignmentRefusals
    .filter(({ how }) => how === "outright")
    .flatMap((refusal) => [
      { ...refusal, resend: true, ...toPersonalGroup },
      { ...refusal, resend: false, ...outOfEveryGroup },
    ]),
].flatMap((move) => (["delivered late", "lost"] as const).map((receipt) => ({ ...move, receipt })));

it.for(movedWhileAssignmentReceiptOutstanding)(
  "a Worker moved $move while the receipt of its retried group assignment is $receipt gets no full rename (first assignment refused $how, resend: $resend)",
  async ({ refuse, resend, moved, group, receipt }, c) => {
    // Arrange
    const { f, t3, world, input } = await prepared(c);
    t3.contract.support.threadGroups = true;
    let refusing = true;
    const refused = await refuse(c, t3.threads, () => refusing);
    const worker = await workerAtWork(world, input);
    await expect.poll(() => refused).toContain(worker.threadId);
    await f.awaitWorkerTitles();
    refusing = false;
    const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
    const reads = holdGroupReads(t3.threads);
    const rename = renameHeldBeforeDispatch(t3.threads, { resend });
    assertOk(await f.renameRun(worker.runId, { title: "Later" }));
    await rename.reached;
    reads.release();
    await assignment.applied;
    moved(t3.threads, worker.threadId);

    // Act
    rename.release();
    await rename.finished;
    assignment.answer(receipt);
    await f.awaitWorkerTitles();
    await withdrawSupport(f, t3, "threadGroups")();
    assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
    await f.awaitWorkerTitles();

    // Assert
    expect(t3.threads.renames).toEqual([]);
    expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
    expect(t3.threads.groups.get(worker.threadId)).toEqual(group);
  },
);

function firstGroupReadFails(threads: ControlledThreads) {
  const read = threads.readGroup.bind(threads);
  threads.readGroup = async () => {
    threads.readGroup = read;
    throw Error("Read failed");
  };
}

function onlySecondGroupReadSucceeds(threads: ControlledThreads) {
  const read = threads.readGroup.bind(threads);
  const state = { count: 0 };
  threads.readGroup = async (target, id) => {
    state.count += 1;
    if (state.count === 1 || state.count >= 3) throw Error("Read failed");
    return read(target, id);
  };
  return state;
}

function renameRefusedAfterSeeingMembership(
  threads: ControlledThreads,
  onAfterFirstAuthorization: () => void,
) {
  let reach = () => {};
  const reached = new Promise<void>((resolve) => (reach = resolve));
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const rename = threads.renameThread.bind(threads);
  threads.renameThread = async (target, request) => {
    threads.renameThread = rename;
    try {
      reach();
      await released;
      if (!(await target.authorizeDispatch())) return { kind: "unavailable" };
      await target.refuseDispatch();
      onAfterFirstAuthorization();
      return await rename(target, request);
    } finally {
      finish();
    }
  };
  return { reached, release, finished };
}

function makePausedMembershipDispatchHarness() {
  const t3 = new ControlledT3();
  t3.connection.approve();
  const threads = t3.threads;
  const state = {
    membership: null as "assigned" | "left" | null,
    assignmentSent: false,
    membershipReads: 0,
    leftCalls: 0,
    dispatched: false,
  };
  const readStarted = Deferred.makeUnsafe<void>();
  const readRelease = Deferred.makeUnsafe<void>();
  const runId = "run-f3";
  const threadId = "thread-f3";
  const contextId = "ctx-f3";
  const endpoint = "http://127.0.0.1:3773/mcp";
  const environmentId = t3.connection.environmentId;
  const authorizationIdentity = t3.connection.identity;
  const snapshot = {
    answered: true,
    contextId,
    environment: { endpoint, environmentId },
    support: {
      threadGroups: true,
      rename: { supported: true, includeEnvironmentId: false },
    },
    lastReadyGrouping: { supported: true, environment: { endpoint, environmentId } },
  };
  const snapshots = {
    latest: () => Effect.succeed(snapshot),
    fresh: () => Effect.succeed(snapshot),
  };
  const recorded = () => state.membership ?? (state.assignmentSent ? "unconfirmed" : null);
  const store = {
    dueWorkerTitleSyncs: () =>
      Effect.succeed(
        state.dispatched
          ? []
          : [{ id: "rec-1", kind: "binding" as const, endpoint, environmentId }],
      ),
    claimWorkerTitleSync: () =>
      Effect.succeed(
        state.dispatched
          ? null
          : {
              kind: "binding" as const,
              recordId: "rec-1",
              runId,
              threadId,
              revision: 1,
              title: "EASEL-1 Entry worker · Later",
              requestId: "req-1",
              compact: 0,
              attempt: 1,
              lastDispatchedKey: null,
              contextId,
              authorizationIdentity,
              endpoint,
              environmentId,
            },
      ),
    workerTitleGroupMembership: () =>
      Effect.gen(function* () {
        state.membershipReads += 1;
        if (state.membershipReads === 3) {
          yield* Deferred.succeed(readStarted, undefined);
          yield* Deferred.await(readRelease);
        }
        return recorded();
      }),
    workerGroupOtherObservedRevision: () => Effect.succeed(0),
    groupWriteAuthority: () => Effect.succeed({ number: 1, title: "Later", authorizationIdentity }),
    authorizeGroupWrite: (_runId: string, _threadId: string, _contextId: string, claim: boolean) =>
      Effect.sync(() => {
        if (claim) state.assignmentSent = true;
        return true;
      }),
    releaseGroupAssignment: () =>
      Effect.sync(() => {
        state.assignmentSent = false;
      }),
    markWorkerGroupAssigned: () =>
      Effect.sync(() => {
        if (state.membership === null) state.membership = "assigned";
      }),
    groupAssignmentUnconfirmed: () =>
      Effect.sync(() => state.membership === null && state.assignmentSent),
    compactWorkerTitleEligible: () => Effect.succeed(false),
    requestCompactWorkerTitle: () => Effect.succeed(false),
    leaveWorkerGroup: (
      _runId: string,
      _threadId: string,
      { onlyIfClaimed = false }: { readonly onlyIfClaimed?: boolean } = {},
    ) =>
      Effect.sync(() => {
        if (state.membership === "left") return false;
        if (onlyIfClaimed && state.membership !== "assigned" && !state.assignmentSent) return false;
        state.membership = "left";
        state.leftCalls += 1;
        return true;
      }),
    authorizeWorkerTitleDispatch: () => Effect.succeed(true),
    refuseWorkerTitleDispatch: () => Effect.void,
    recordWorkerTitleSync: () =>
      Effect.sync(() => {
        state.dispatched = true;
        return false;
      }),
  } as unknown as RunStore;
  const run = { id: runId, endpoint, environment_id: environmentId } as unknown as RunRow;
  return { threads, state, readStarted, readRelease, run, runId, threadId, snapshots, store };
}

it("a Worker moved out of its Run group after a retried assignment applied but lost its receipt before a restart gets no full rename resumed after the restart", async (c) => {
  // Arrange
  const { fixture, worker, accept } = await workerGroupingRefused(c);
  const { t3 } = fixture;
  await withdrawSupport(fixture.f, t3, "rename")();
  accept();
  const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
  assertOk(await fixture.f.renameRun(worker.runId, { title: "Later" }));
  await assignment.applied;
  assignment.answer("lost");
  await fixture.f.close();
  movedToPersonal(t3.threads, worker.threadId);
  t3.contract.support.rename = true;
  firstGroupReadFails(t3.threads);

  // Act
  await fixture.reopen();
  await fixture.f.reconcileRuns();
  await fixture.f.awaitWorkerTitles();
  await withdrawSupport(fixture.f, t3, "threadGroups")();
  assertOk(await fixture.f.renameRun(worker.runId, { title: "Flat list" }));
  await fixture.f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
  expect(t3.threads.groups.get(worker.threadId)).toEqual(personalGroup);
});

it("a Worker moved out of its Run group after a retried assignment applied but lost its receipt during its full rename is not renamed again once grouping disappears", async (c) => {
  // Arrange
  const { fixture, worker, accept } = await workerGroupingRefused(c);
  const { f, t3, world } = fixture;
  accept();
  const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
  const reads = holdGroupReads(t3.threads);
  const renamed = await heldWorkerRename(world, worker.runId, "Later");
  reads.release();
  await assignment.applied;
  assignment.answer("lost");
  movedToPersonal(t3.threads, worker.threadId);
  t3.contract.support.threadGroups = false;

  // Act
  renamed.release();
  await f.awaitWorkerTitles();
  assertOk(await f.recheckConnection());
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(renamed.sent).toMatchObject({ title: fullTitle("Later") });
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([fullTitle("Later")]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Later"));
  expect(t3.threads.groups.get(worker.threadId)).toEqual(personalGroup);
});

it.for([toPersonalGroup, outOfEveryGroup])(
  "a Worker moved $move after a lost receipt is preserved when serialized confirmation fails its first read but acknowledgement reads the move",
  async ({ moved, group }, c) => {
    // Arrange
    const { fixture, worker, accept } = await workerGroupingRefused(c);
    const { f, t3, world } = fixture;
    accept();
    const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
    const reads = holdGroupReads(t3.threads);
    const renamed = await heldWorkerRename(world, worker.runId, "Later");
    reads.release();
    await assignment.applied;
    assignment.answer("lost");
    moved(t3.threads, worker.threadId);
    firstGroupReadFails(t3.threads);

    // Act
    renamed.release();
    await f.awaitWorkerTitles();
    await withdrawSupport(f, t3, "threadGroups")();
    assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
    await f.awaitWorkerTitles();

    // Assert
    expect(renamed.sent).toMatchObject({ title: fullTitle("Later") });
    expect(t3.threads.renames.map((rename) => rename.title)).toEqual([fullTitle("Later")]);
    expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Later"));
    expect(t3.threads.groups.get(worker.threadId)).toEqual(group);
  },
);

it.for([toPersonalGroup, outOfEveryGroup])(
  "a Worker moved $move after a lost receipt is preserved when serialized confirmation fails its first read, the preliminary read sees the move, and authorization reads fail",
  async ({ moved, group }, c) => {
    // Arrange
    const { fixture, worker, accept } = await workerGroupingRefused(c);
    const { f, t3 } = fixture;
    await withdrawSupport(f, t3, "rename")();
    accept();
    const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
    assertOk(await f.renameRun(worker.runId, { title: "Later" }));
    await assignment.applied;
    assignment.answer("lost");
    await f.awaitWorkerTitles();
    moved(t3.threads, worker.threadId);
    const reads = onlySecondGroupReadSucceeds(t3.threads);

    // Act
    t3.contract.support.rename = true;
    assertOk(await f.recheckConnection());
    await f.reconcileRuns();
    await f.awaitWorkerTitles();
    await withdrawSupport(f, t3, "threadGroups")();
    assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
    await f.awaitWorkerTitles();

    // Assert
    expect(reads.count).toBe(2);
    expect(t3.threads.renames).toEqual([]);
    expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
    expect(t3.threads.groups.get(worker.threadId)).toEqual(group);
  },
);

it.for([false, true])(
  "a Worker moved to a personal group while the receipt of its retried group assignment is held keeps its observed move if grouping disappears before confirmation (resend: %s)",
  async (resend, c) => {
    // Arrange
    const { fixture, worker, accept } = await workerGroupingRefused(c);
    const { f, t3 } = fixture;
    accept();
    const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
    const reads = holdGroupReads(t3.threads);
    const rename = renameHeldBeforeDispatch(t3.threads, { resend });
    assertOk(await f.renameRun(worker.runId, { title: "Later" }));
    await rename.reached;
    reads.release();
    await assignment.applied;
    movedToPersonal(t3.threads, worker.threadId);

    // Act
    rename.release();
    await rename.finished;
    await withdrawSupport(f, t3, "threadGroups")();
    assignment.answer("lost");
    await f.awaitWorkerTitles();
    assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
    await f.awaitWorkerTitles();

    // Assert
    expect(t3.threads.renames).toEqual([]);
    expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
    expect(t3.threads.groups.get(worker.threadId)).toEqual(personalGroup);
  },
);

it("a Worker seen in its Run group during first rename authorization then removed from every group before resend is preserved when receipt is lost and confirmation fails", async (c) => {
  // Arrange
  const { fixture, worker, accept } = await workerGroupingRefused(c);
  const { f, t3 } = fixture;
  accept();
  const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
  const reads = holdGroupReads(t3.threads);
  const rename = renameRefusedAfterSeeingMembership(t3.threads, () => {
    removedFromEveryGroup(t3.threads, worker.threadId);
  });
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));
  await rename.reached;
  reads.release();
  await assignment.applied;

  // Act
  rename.release();
  await rename.finished;
  firstGroupReadFails(t3.threads);
  assignment.answer("lost");
  await f.awaitWorkerTitles();
  await withdrawSupport(f, t3, "threadGroups")();
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
  expect(t3.threads.groups.get(worker.threadId)).toBeUndefined();
});

it.live(
  "a Worker removed from every group when an in-flight assignment loses its receipt while rename authorization awaits membership is preserved when confirmation fails",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        const { threads, state, readStarted, readRelease, run, runId, threadId, snapshots, store } =
          makePausedMembershipDispatchHarness();
        const changes = { onRunChanged: () => Effect.void } as unknown as LiveChanges;
        const dispatch = yield* openWorkerTitleDispatch(
          store,
          threads,
          snapshots as never,
          changes,
        );
        const assignment = assignmentReceiptHeldAfterApplying(threads);
        const rename = renameHeldBeforeDispatch(threads);
        dispatch.queue(runId);
        yield* Effect.promise(() => rename.reached);
        dispatch.assignGroup(run, threadId);
        yield* Effect.promise(() => assignment.applied);

        // Act
        rename.release();
        yield* Deferred.await(readStarted);
        assignment.answer("lost");
        yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)));
        removedFromEveryGroup(threads, threadId);
        yield* Deferred.succeed(readRelease, undefined);
        yield* Effect.promise(() => rename.finished);
        firstGroupReadFails(threads);
        yield* dispatch.idle.await;

        // Assert
        expect(state.membership).toBe("left");
        expect(state.leftCalls).toBe(1);
        expect(threads.renames).toEqual([]);
      }),
    ),
);

type AssignmentOutcome = "applied" | "refused";

function retriedAssignmentHeldBeforeApplying(threads: ControlledThreads) {
  let authorize = () => {};
  const authorized = new Promise<void>((resolve) => (authorize = resolve));
  let decide = (_outcome: AssignmentOutcome) => {};
  const decided = new Promise<AssignmentOutcome>((resolve) => (decide = resolve));
  const write = threads.setGroup.bind(threads);
  threads.setGroup = async (target, id, group) => {
    threads.setGroup = write;
    assert(await target.authorizeDispatch());
    authorize();
    if ((await decided) === "refused")
      throw new T3Failure("refused", "T3 Code tool returned isError");
    threads.groups.set(id, group);
  };
  return { authorized, decide };
}

function retriedAssignmentHeldBeforeApplyingAndReceipt(threads: ControlledThreads) {
  let authorize = () => {};
  const authorized = new Promise<void>((resolve) => (authorize = resolve));
  let apply = () => {};
  const applied = new Promise<void>((resolve) => (apply = resolve));
  let finishReceipt = (_outcome: "delivered" | "lost") => {};
  const receipt = new Promise<"delivered" | "lost">((resolve) => (finishReceipt = resolve));
  let settle = () => {};
  const settled = new Promise<void>((resolve) => (settle = resolve));
  const write = threads.setGroup.bind(threads);
  threads.setGroup = async (target, id, group) => {
    threads.setGroup = write;
    try {
      assert(await target.authorizeDispatch());
      authorize();
      await applied;
      threads.groups.set(id, group);
      if ((await receipt) === "lost") throw new T3Failure("unavailable", "Receipt lost");
    } finally {
      settle();
    }
  };
  return { authorized, apply, finishReceipt, settled };
}

function renameAfterRejectedAuthorization(threads: ControlledThreads, onFirstRejected: () => void) {
  let reach = () => {};
  const reached = new Promise<void>((resolve) => (reach = resolve));
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const rename = threads.renameThread.bind(threads);
  threads.renameThread = async (target, request) => {
    threads.renameThread = rename;
    try {
      reach();
      await released;
      expect(await target.authorizeDispatch()).toBe(false);
      onFirstRejected();
      return await rename(target, request);
    } finally {
      finish();
    }
  };
  return { reached, release, finished };
}

function holdFifthGroupReadAfterFourFailures(threads: ControlledThreads, threadId: string) {
  let reach = () => {};
  const reached = new Promise<void>((resolve) => (reach = resolve));
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const read = threads.readGroup.bind(threads);
  const state = { count: 0 };
  threads.readGroup = async (target, id) => {
    if (id !== threadId) return read(target, id);
    state.count += 1;
    if (state.count <= 4) throw Error("Read failed");
    if (state.count === 5) {
      reach();
      await released;
    }
    return read(target, id);
  };
  return { reached, release, state };
}

function renameRejectingSecondAuthorizationAfterReadFailure(threads: ControlledThreads) {
  let reach = () => {};
  const reached = new Promise<void>((resolve) => (reach = resolve));
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const rename = threads.renameThread.bind(threads);
  threads.renameThread = async (target) => {
    threads.renameThread = rename;
    try {
      reach();
      await released;
      expect(await target.authorizeDispatch()).toBe(false);
      firstGroupReadFails(threads);
      expect(await target.authorizeDispatch()).toBe(false);
      return { kind: "unavailable" };
    } finally {
      finish();
    }
  };
  return { reached, release, finished };
}

function holdFirstGroupReadAndFailSecond(threads: ControlledThreads) {
  let capture = () => {};
  const captured = new Promise<void>((resolve) => (capture = resolve));
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let failSecond = () => {};
  const secondFailed = new Promise<void>((resolve) => (failSecond = resolve));
  const read = threads.readGroup.bind(threads);
  let phase = 0;
  threads.readGroup = async (target, id) => {
    phase += 1;
    if (phase === 1) {
      const snapshot = await read(target, id);
      capture();
      await released;
      return snapshot;
    }
    if (phase === 2) {
      threads.readGroup = read;
      failSecond();
      throw Error("Compaction read failed");
    }
    return read(target, id);
  };
  return { captured, release, secondFailed };
}

it.effect(
  "a personal group observed before a retried assignment applies is cleared when Run membership is confirmed before a lost receipt and failed settlement read",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c);
      const { t3 } = f;
      t3.contract.support.threadGroups = true;
      let refusing = true;
      const refused = refuseGroupWritesAfterDispatch(t3.threads, () => refusing);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      yield* Effect.promise(() => expect.poll(() => refused).toContain(worker.threadId));
      yield* f.factory.awaitWorkerTitles();
      refusing = false;
      const assignment = retriedAssignmentHeldBeforeApplyingAndReceipt(t3.threads);
      const reads = holdGroupReads(t3.threads);
      const rename = renameAfterRejectedAuthorization(t3.threads, () => assignment.apply());
      assert((yield* f.factory.renameRun(worker.runId, { title: "Later" })).ok);
      yield* Effect.promise(() => rename.reached);
      reads.release();
      yield* Effect.promise(() => assignment.authorized);
      movedToPersonal(t3.threads, worker.threadId);

      // Act
      rename.release();
      yield* Effect.promise(() => rename.finished);
      firstGroupReadFails(t3.threads);
      assignment.finishReceipt("lost");
      yield* Effect.promise(() => assignment.settled);
      yield* f.factory.awaitWorkerTitles();
      yield* TestClock.adjust(1000);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();

      // Assert
      expect(t3.threads.groups.get(worker.threadId)).toEqual({
        id: worker.runId,
        name: "EASEL-1 · Later",
      });
      expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
    }),
);

it.effect(
  "a pre-application personal group snapshot arriving after lost-receipt cleanup blocks overwrites while unreadable and still compacts once Run membership is verified",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c);
      const { t3 } = f;
      t3.contract.support.threadGroups = true;
      let refusing = true;
      const refused = refuseGroupWritesAfterDispatch(t3.threads, () => refusing);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      yield* Effect.promise(() => expect.poll(() => refused).toContain(worker.threadId));
      yield* f.factory.awaitWorkerTitles();
      refusing = false;
      const assignment = retriedAssignmentHeldBeforeApplyingAndReceipt(t3.threads);
      const reads = holdGroupReads(t3.threads);
      const rename = renameHeldBeforeDispatch(t3.threads);
      assert((yield* f.factory.renameRun(worker.runId, { title: "Later" })).ok);
      yield* Effect.promise(() => rename.reached);
      reads.release();
      yield* Effect.promise(() => assignment.authorized);
      movedToPersonal(t3.threads, worker.threadId);
      let snapshotCaptured = () => {};
      const captured = new Promise<void>((resolve) => (snapshotCaptured = resolve));
      let releaseSnapshot = () => {};
      const snapshotReleased = new Promise<void>((resolve) => (releaseSnapshot = resolve));
      const read = t3.threads.readGroup.bind(t3.threads);
      t3.threads.readGroup = async (target, id) => {
        t3.threads.readGroup = read;
        const snapshot = await read(target, id);
        snapshotCaptured();
        await snapshotReleased;
        return snapshot;
      };

      // Act
      rename.release();
      yield* Effect.promise(() => captured);
      assignment.apply();
      assignment.finishReceipt("lost");
      yield* Effect.promise(() => assignment.settled);
      yield* Effect.yieldNow;
      releaseSnapshot();
      yield* Effect.promise(() => rename.finished);
      yield* f.factory.awaitWorkerTitles();
      yield* TestClock.adjust(1000);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();

      // Assert
      expect(t3.threads.groups.get(worker.threadId)).toEqual({
        id: worker.runId,
        name: "EASEL-1 · Later",
      });
      expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
    }),
);

it.effect(
  "a personal group observed before a retried assignment applies with a transiently unreadable cleanup recheck still compacts once Run membership is readable",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const { f, t3, worker, assignment, rename } =
        yield* fullRenameCheckedWhileRetriedAssignmentIsUnapplied(c);
      movedToPersonal(t3.threads, worker.threadId);

      // Act
      rename.release();
      yield* Effect.promise(() => rename.finished);
      firstGroupReadFails(t3.threads);
      assignment.decide("applied");
      yield* f.factory.awaitWorkerTitles();
      yield* TestClock.adjust(1000);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();

      // Assert
      expect(t3.threads.groups.get(worker.threadId)).toEqual({
        id: worker.runId,
        name: "EASEL-1 · Later",
      });
      expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
    }),
);

it("an unrelated Run's group assignment starting during another Worker's post-settlement acknowledgement read does not discard the observed removal", async (c) => {
  // Arrange
  const { fixture, worker: workerA, accept } = await workerGroupingRefused(c);
  const { f, t3, world, input } = fixture;
  await withdrawSupport(f, t3, "rename")();
  accept();
  const assignmentA = assignmentReceiptHeldAfterApplying(t3.threads);
  assertOk(await f.renameRun(workerA.runId, { title: "Later" }));
  await assignmentA.applied;
  assignmentA.answer("lost");
  await f.awaitWorkerTitles();
  removedFromEveryGroup(t3.threads, workerA.threadId);
  const ackRead = holdFifthGroupReadAfterFourFailures(t3.threads, workerA.threadId);

  // Act
  t3.contract.support.rename = true;
  assertOk(await f.recheckConnection());
  await f.reconcileRuns();
  await ackRead.reached;
  const workerB = await workerAtWork(world, { ...input, requestId: "run-b" });
  await expect.poll(() => t3.threads.groups.get(workerB.threadId)?.id).toBe(workerB.runId);
  ackRead.release();
  await f.awaitWorkerTitles();
  await withdrawSupport(f, t3, "threadGroups")();
  assertOk(await f.renameRun(workerA.runId, { title: "Flat list" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(ackRead.state.count).toBe(5);
  expect(
    t3.threads.renames
      .filter((entry) => entry.threadId === workerA.threadId)
      .map((entry) => entry.title),
  ).toEqual([fullTitle("Later")]);
  expect(t3.threads.threadTitle(workerA.threadId)).toBe(fullTitle("Later"));
  expect(t3.threads.groups.get(workerA.threadId)).toBeUndefined();
});

it("a personal group observed while an applied assignment receipt is held blocks a subsequent full rename when authorization reads fail", async (c) => {
  // Arrange
  const { fixture, worker, accept } = await workerGroupingRefused(c);
  const { f, t3 } = fixture;
  accept();
  const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
  const reads = holdGroupReads(t3.threads);
  const rename = renameRejectingSecondAuthorizationAfterReadFailure(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));
  await rename.reached;
  reads.release();
  await assignment.applied;
  movedToPersonal(t3.threads, worker.threadId);

  // Act
  rename.release();
  await rename.finished;
  assignment.answer("lost");
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
  expect(t3.threads.groups.get(worker.threadId)).toEqual(personalGroup);
});

it("a personal group observed while an applied assignment receipt is held survives a restart when grouping is unavailable", async (c) => {
  // Arrange
  const { fixture, worker, accept } = await workerGroupingRefused(c);
  const { f, t3 } = fixture;
  accept();
  const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
  const reads = holdGroupReads(t3.threads);
  const rename = renameHeldBeforeDispatch(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));
  await rename.reached;
  reads.release();
  await assignment.applied;
  movedToPersonal(t3.threads, worker.threadId);
  rename.release();
  await rename.finished;

  // Act
  await f.close();
  t3.contract.support.threadGroups = false;
  await fixture.reopen();
  await fixture.f.reconcileRuns();
  await fixture.f.awaitWorkerTitles();
  assertOk(await fixture.f.renameRun(worker.runId, { title: "Flat list" }));
  await fixture.f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
  expect(t3.threads.groups.get(worker.threadId)).toEqual(personalGroup);
});

function makeDelayedAckSnapshotHarness() {
  const t3 = new ControlledT3();
  t3.connection.approve();
  const threads = t3.threads;
  const state = {
    membership: null as "assigned" | "left" | null,
    assignmentSent: false,
    otherObserved: false,
    otherObservedRevision: 0,
    compactQueued: false,
    compactQueuedAtRecord: false,
    membershipReads: 0,
    dispatched: false,
  };
  const ackRecheckPaused = Deferred.makeUnsafe<void>();
  const ackRecheckRelease = Deferred.makeUnsafe<void>();
  const runId = "run-f8";
  const threadId = "thread-f8";
  const rename = threads.renameThread.bind(threads);
  threads.renameThread = async (target, request) => {
    threads.renameThread = rename;
    assert(await target.authorizeDispatch());
    return { kind: "acknowledged", threadId: request.threadId, title: request.title };
  };
  const contextId = "ctx-f8";
  const endpoint = "http://127.0.0.1:3773/mcp";
  const environmentId = t3.connection.environmentId;
  const authorizationIdentity = t3.connection.identity;
  const snapshot = {
    answered: true,
    contextId,
    environment: { endpoint, environmentId },
    support: {
      threadGroups: true,
      rename: { supported: true, includeEnvironmentId: false },
    },
    lastReadyGrouping: { supported: true, environment: { endpoint, environmentId } },
  };
  const snapshots = {
    latest: () => Effect.succeed(snapshot),
    fresh: () => Effect.succeed(snapshot),
  };
  const recorded = () => {
    if (state.membership === "left") return "left" as const;
    if (state.otherObserved) return "other-observed" as const;
    return state.membership ?? (state.assignmentSent ? ("unconfirmed" as const) : null);
  };
  const claim = {
    kind: "binding" as const,
    recordId: "binding-f8",
    runId,
    threadId,
    revision: 1,
    title: fullTitle("Later"),
    requestId: "req-f8",
    compact: 0,
    attempt: 1,
    lastDispatchedKey: null,
    contextId,
    authorizationIdentity,
    endpoint,
    environmentId,
  };
  const store = {
    dueWorkerTitleSyncs: () =>
      Effect.sync(() =>
        state.dispatched ? [] : [{ id: claim.recordId, kind: claim.kind, endpoint, environmentId }],
      ),
    claimWorkerTitleSync: () => Effect.sync(() => (state.dispatched ? null : claim)),
    workerTitleGroupMembership: () =>
      Effect.gen(function* () {
        state.membershipReads += 1;
        if (state.membershipReads === 5) {
          yield* Deferred.succeed(ackRecheckPaused, undefined);
          yield* Deferred.await(ackRecheckRelease);
        }
        return recorded();
      }),
    workerGroupOtherObservedRevision: () => Effect.sync(() => state.otherObservedRevision),
    groupWriteAuthority: () => Effect.succeed({ number: 1, title: "Later", authorizationIdentity }),
    authorizeGroupWrite: (
      _runId: string,
      _threadId: string,
      _contextId: string,
      claimWrite: boolean,
    ) =>
      Effect.sync(() => {
        if (claimWrite) state.assignmentSent = true;
        return true;
      }),
    releaseGroupAssignment: () =>
      Effect.sync(() => {
        state.assignmentSent = false;
        state.otherObserved = false;
      }),
    markWorkerGroupAssigned: (
      _runId: string,
      _threadId: string,
      { verifiedObservation }: { readonly verifiedObservation?: number } = {},
    ) =>
      Effect.sync(() => {
        if (state.membership === "left") return;
        if (verifiedObservation !== undefined) {
          if (!state.otherObserved || state.otherObservedRevision === verifiedObservation) {
            state.membership = "assigned";
            state.otherObserved = false;
          }
          return;
        }
        if (state.membership === null && !state.otherObserved) state.membership = "assigned";
      }),
    observeOtherWorkerGroup: () =>
      Effect.sync(() => {
        if (state.membership === "left") return;
        if (state.membership !== "assigned" && !state.assignmentSent) return;
        state.otherObserved = true;
        state.otherObservedRevision += 1;
        state.compactQueued = false;
      }),
    groupAssignmentUnconfirmed: () =>
      Effect.sync(
        () =>
          state.membership !== "left" &&
          ((state.membership === null && state.assignmentSent) || state.otherObserved),
      ),
    compactWorkerTitleEligible: () =>
      Effect.sync(
        () => state.membership !== "left" && !state.otherObserved && !state.compactQueued,
      ),
    requestCompactWorkerTitle: () =>
      Effect.sync(() => {
        if (state.membership === "left" || state.otherObserved) return false;
        state.compactQueued = true;
        return true;
      }),
    leaveWorkerGroup: () =>
      Effect.sync(() => {
        state.membership = "left";
        state.otherObserved = false;
        state.compactQueued = false;
        return true;
      }),
    authorizeWorkerTitleDispatch: () => Effect.succeed(true),
    refuseWorkerTitleDispatch: () => Effect.void,
    recordWorkerTitleSync: () =>
      Effect.sync(() => {
        state.compactQueuedAtRecord = state.compactQueued;
        state.dispatched = true;
        return false;
      }),
  } as unknown as RunStore;
  const run = { id: runId, endpoint, environment_id: environmentId } as unknown as RunRow;
  return {
    threads,
    state,
    ackRecheckPaused,
    ackRecheckRelease,
    run,
    runId,
    threadId,
    snapshots,
    store,
  };
}

function holdFirstGroupReadSnapshot(threads: ControlledThreads) {
  let capture = () => {};
  const captured = new Promise<void>((resolve) => (capture = resolve));
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const read = threads.readGroup.bind(threads);
  threads.readGroup = async (target, id) => {
    threads.readGroup = read;
    const snapshot = await read(target, id);
    capture();
    await released;
    return snapshot;
  };
  return { captured, release };
}

function pauseFirstReadAndHoldSecondSnapshot(threads: ControlledThreads, threadId: string) {
  let reachFirst = () => {};
  const firstReached = new Promise<void>((resolve) => (reachFirst = resolve));
  let releaseFirst = () => {};
  const firstReleased = new Promise<void>((resolve) => (releaseFirst = resolve));
  let captureSecond = () => {};
  const secondCaptured = new Promise<void>((resolve) => (captureSecond = resolve));
  let releaseSecond = () => {};
  const secondReleased = new Promise<void>((resolve) => (releaseSecond = resolve));
  const read = threads.readGroup.bind(threads);
  let calls = 0;
  threads.readGroup = async (target, id) => {
    if (id !== threadId) return read(target, id);
    calls += 1;
    if (calls === 1) {
      reachFirst();
      await firstReleased;
      return read(target, id);
    }
    if (calls === 2) {
      threads.readGroup = read;
      const snapshot = await read(target, id);
      captureSecond();
      await secondReleased;
      return snapshot;
    }
    return read(target, id);
  };
  return { firstReached, releaseFirst, secondCaptured, releaseSecond };
}

it.live(
  "a delayed pre-application personal group snapshot arriving during full rename acknowledgement re-confirms the join and preserves compaction",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        const {
          threads,
          state,
          ackRecheckPaused,
          ackRecheckRelease,
          run,
          runId,
          threadId,
          snapshots,
          store,
        } = makeDelayedAckSnapshotHarness();
        const changes = { onRunChanged: () => Effect.void } as unknown as LiveChanges;
        const dispatch = yield* openWorkerTitleDispatch(
          store,
          threads,
          snapshots as never,
          changes,
        );
        const assignment = retriedAssignmentHeldBeforeApplyingAndReceipt(threads);

        // Act
        dispatch.queue(runId);
        yield* Deferred.await(ackRecheckPaused);
        dispatch.assignGroup(run, threadId);
        yield* Effect.promise(() => assignment.authorized);
        movedToPersonal(threads, threadId);
        const delayedSnapshot = holdFirstGroupReadSnapshot(threads);
        yield* Deferred.succeed(ackRecheckRelease, undefined);
        yield* Effect.promise(() => delayedSnapshot.captured);
        assignment.apply();
        assignment.finishReceipt("delivered");
        yield* Effect.promise(() => assignment.settled);
        yield* Effect.promise(() => expect.poll(() => state.compactQueued).toBe(true));
        delayedSnapshot.release();
        yield* dispatch.idle.await;

        // Assert
        expect(state.membership).toBe("assigned");
        expect(state.otherObserved).toBe(false);
        expect(state.compactQueued).toBe(true);
        expect(state.compactQueuedAtRecord).toBe(true);
      }),
    ),
);

it.live(
  "observeAssignmentSettled detects an assignment that starts and finishes during an awaited read and clears observer state afterwards",
  () =>
    Effect.gen(function* () {
      // Arrange
      const { threads, run, runId, threadId, snapshots, store } = makeDelayedAckSnapshotHarness();
      const groups = openWorkerGroups(store, threads, snapshots as never);
      const otherRun = {
        ...run,
        id: "run-other",
      };

      // Act
      const target = { endpoint: run.endpoint, environmentId: run.environment_id };
      const duringSame = yield* groups.observeAssignmentSettled(
        runId,
        threadId,
        Effect.gen(function* () {
          groups.assign(run, threadId);
          yield* groups.confirmSentAssignment(runId, target, threadId);
          return "ungrouped" as const;
        }),
      );
      const duringOther = yield* groups.observeAssignmentSettled(
        runId,
        threadId,
        Effect.gen(function* () {
          groups.assign(otherRun, "thread-other");
          yield* groups.confirmSentAssignment(otherRun.id, target, "thread-other");
          return "ungrouped" as const;
        }),
      );
      const afterQuiet = yield* groups.observeAssignmentSettled(
        runId,
        threadId,
        Effect.succeed("ungrouped" as const),
      );

      // Assert
      expect(duringSame).toEqual({ value: "ungrouped", assignmentSettled: false });
      expect(duringOther).toEqual({ value: "ungrouped", assignmentSettled: true });
      expect(afterQuiet).toEqual({ value: "ungrouped", assignmentSettled: true });
    }),
);

it("a delayed positive group sync response started before a newer personal group observation does not clear the move when grouping disappears", async (c) => {
  // Arrange
  const { fixture, worker, accept } = await workerGroupingRefused(c);
  const { f, t3 } = fixture;
  accept();
  const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
  const reads = holdGroupReads(t3.threads);
  const rename = renameHeldBeforeDispatch(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));
  await rename.reached;
  reads.release();
  await assignment.applied;
  const race = pauseFirstReadAndHoldSecondSnapshot(t3.threads, worker.threadId);

  // Act
  rename.release();
  await race.firstReached;
  assignment.answer("lost");
  assertOk(await f.renameRun(worker.runId, { title: "Second" }));
  await race.secondCaptured;
  movedToPersonal(t3.threads, worker.threadId);
  race.releaseFirst();
  await rename.finished;
  await withdrawSupport(f, t3, "threadGroups")();
  race.releaseSecond();
  await f.awaitWorkerTitles();
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
  expect(t3.threads.groups.get(worker.threadId)).toEqual(personalGroup);
});

it("a delayed personal group response arriving after successful assignment cleanup with a failed compaction read still blocks overwrites once grouping disappears", async (c) => {
  // Arrange
  const { fixture, worker, accept } = await workerGroupingRefused(c);
  const { f, t3 } = fixture;
  accept();
  const assignment = assignmentReceiptHeldAfterApplying(t3.threads);
  const reads = holdGroupReads(t3.threads);
  const rename = renameHeldBeforeDispatch(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "Later" }));
  await rename.reached;
  reads.release();
  await assignment.applied;
  movedToPersonal(t3.threads, worker.threadId);
  const delayedRead = holdFirstGroupReadAndFailSecond(t3.threads);

  // Act
  rename.release();
  await delayedRead.captured;
  assignment.answer("delivered late");
  await delayedRead.secondFailed;
  await new Promise((resolve) => setTimeout(resolve, 20));
  delayedRead.release();
  await rename.finished;
  await f.awaitWorkerTitles();
  await withdrawSupport(f, t3, "threadGroups")();
  assertOk(await f.renameRun(worker.runId, { title: "Flat list" }));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames).toEqual([]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(fullTitle());
  expect(t3.threads.groups.get(worker.threadId)).toEqual(personalGroup);
});

function fullRenameCheckedWhileRetriedAssignmentIsUnapplied(c: TestContext) {
  return Effect.gen(function* () {
    const f = yield* preparedService(c);
    const { t3 } = f;
    t3.contract.support.threadGroups = true;
    let refusing = true;
    const refused = refuseGroupWritesAfterDispatch(t3.threads, () => refusing);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    yield* Effect.promise(() => expect.poll(() => refused).toContain(worker.threadId));
    yield* f.factory.awaitWorkerTitles();
    refusing = false;
    const assignment = retriedAssignmentHeldBeforeApplying(t3.threads);
    const reads = holdGroupReads(t3.threads);
    const rename = renameHeldBeforeDispatch(t3.threads);
    assert((yield* f.factory.renameRun(worker.runId, { title: "Later" })).ok);
    yield* Effect.promise(() => rename.reached);
    reads.release();
    yield* Effect.promise(() => assignment.authorized);
    return { f, t3, worker, assignment, rename };
  });
}

it.effect(
  "a full Worker rename checked against a personal group while its retried group assignment is unapplied lets the Worker join its Run group and be compacted once it applies",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const { f, t3, worker, assignment, rename } =
        yield* fullRenameCheckedWhileRetriedAssignmentIsUnapplied(c);
      movedToPersonal(t3.threads, worker.threadId);

      // Act
      rename.release();
      yield* Effect.promise(() => rename.finished);
      assignment.decide("applied");
      yield* f.factory.awaitWorkerTitles();
      yield* TestClock.adjust(1000);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();

      // Assert
      expect(t3.threads.groups.get(worker.threadId)).toEqual({
        id: worker.runId,
        name: "EASEL-1 · Later",
      });
      expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
    }),
);

it.effect(
  "a full Worker rename checked while its retried group assignment is unapplied lets the Worker join its Run group and be compacted once it applies",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const { f, t3, worker, assignment, rename } =
        yield* fullRenameCheckedWhileRetriedAssignmentIsUnapplied(c);

      // Act
      rename.release();
      yield* Effect.promise(() => rename.finished);
      assignment.decide("applied");
      yield* f.factory.awaitWorkerTitles();
      yield* TestClock.adjust(1000);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();

      // Assert
      yield* Effect.promise(() =>
        expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle),
      );
      expect(t3.threads.groups.get(worker.threadId)).toEqual({
        id: worker.runId,
        name: "EASEL-1 · Later",
      });
    }),
);

it.effect(
  "a full Worker rename checked while its retried group assignment is unapplied follows the Run once T3 Code refuses that assignment",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const { f, t3, worker, assignment, rename } =
        yield* fullRenameCheckedWhileRetriedAssignmentIsUnapplied(c);

      // Act
      rename.release();
      yield* Effect.promise(() => rename.finished);
      assignment.decide("refused");
      yield* f.factory.awaitWorkerTitles();
      yield* TestClock.adjust(1000);
      yield* f.factory.reconcileRuns();
      yield* f.factory.awaitWorkerTitles();

      // Assert
      yield* Effect.promise(() =>
        expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(fullTitle("Later")),
      );
      expect(t3.threads.groups.size).toBe(0);
    }),
);

const compactSecondTitle = "Parallel work · EASEL-1";

async function twoCompactWorkers(c: TestContext) {
  const fixture = await prepared(c, handoffFlow);
  const { t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  const first = await workerAtWork(world, input);
  const second = await resultReleasedToSecondWorker(world, await resultReported(world, first));
  await expect
    .poll(() => [first, second].map((worker) => t3.threads.threadTitle(worker.threadId)))
    .toEqual([compactTitle, compactSecondTitle]);
  await fixture.f.awaitWorkerTitles();
  return { fixture, first, second };
}

function unreadableGroup(threads: ControlledThreads, threadId: string) {
  const read = threads.readGroup.bind(threads);
  let failed = 0;
  threads.readGroup = async (target, id) => {
    if (id !== threadId) return read(target, id);
    failed++;
    throw Error("Read failed");
  };
  return () => failed;
}

it("a Run rename whose group header sync was incomplete before grouping disappeared restores no compact Worker after a restart", async (c) => {
  // Arrange
  const { fixture, first, second } = await twoCompactWorkers(c);
  const { t3 } = fixture;
  const failedReads = unreadableGroup(t3.threads, first.threadId);
  assertOk(await fixture.f.renameRun(first.runId, { title: "Later" }));
  await expect.poll(() => t3.threads.groups.get(second.threadId)?.name).toBe("EASEL-1 · Later");
  await expect.poll(failedReads).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await withdrawSupport(fixture.f, t3, "threadGroups")();
  await fixture.f.close();

  // Act
  await fixture.reopen();
  await fixture.f.reconcileRuns();
  const inspections = countedInspections(t3);
  await expect.poll(inspections).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await fixture.f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([
    compactTitle,
    compactSecondTitle,
  ]);
  expect(t3.threads.threadTitle(first.threadId)).toBe(compactTitle);
  expect(t3.threads.threadTitle(second.threadId)).toBe(compactSecondTitle);
});

it("a Run rename whose group sync is still queued when grouping disappears restores no compact Worker", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  t3.contract.support.threadGroups = true;
  const worker = await workerAtWork(world, input);
  await expect.poll(() => t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
  await f.awaitWorkerTitles();
  const reads = holdGroupReads(t3.threads);
  assertOk(await f.renameRun(worker.runId, { title: "First" }));
  await reads.reached;
  assertOk(await f.renameRun(worker.runId, { title: "Second" }));
  await withdrawSupport(f, t3, "threadGroups")();
  const inspections = countedInspections(t3);

  // Act
  reads.release();
  await expect.poll(inspections).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await f.awaitWorkerTitles();

  // Assert
  expect(t3.threads.renames.map((rename) => rename.title)).toEqual([compactTitle]);
  expect(t3.threads.threadTitle(worker.threadId)).toBe(compactTitle);
});

it("a Run rename after grouping disappeared still restores the compact Workers whose earlier header sync was incomplete", async (c) => {
  // Arrange
  const { fixture, first, second } = await twoCompactWorkers(c);
  const { t3 } = fixture;
  const failedReads = unreadableGroup(t3.threads, first.threadId);
  assertOk(await fixture.f.renameRun(first.runId, { title: "Later" }));
  await expect.poll(() => t3.threads.groups.get(second.threadId)?.name).toBe("EASEL-1 · Later");
  await expect.poll(failedReads).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await withdrawSupport(fixture.f, t3, "threadGroups")();
  await fixture.reopen();
  await fixture.f.reconcileRuns();
  const inspections = countedInspections(t3);
  await expect.poll(inspections).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Act
  assertOk(await fixture.f.renameRun(first.runId, { title: "Flat list" }));

  // Assert
  await expect
    .poll(() => [first, second].map((worker) => t3.threads.threadTitle(worker.threadId)))
    .toEqual([fullTitle("Flat list"), "EASEL-1 Parallel work · Flat list"]);
  await fixture.f.awaitWorkerTitles();
  expect(
    t3.threads.renames
      .map((rename) => rename.title)
      .slice(2)
      .sort(),
  ).toEqual(["EASEL-1 Entry worker · Flat list", "EASEL-1 Parallel work · Flat list"]);
});

it("a Worker bound while an earlier Worker's group confirmation holds its Run's group work is grouped once and compacted after a restart", async (c) => {
  // Arrange
  const fixture = await prepared(c, handoffFlow);
  const { t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  const writes = recordedGroupWrites(t3.threads);
  const reads = firstGroupReadUnanswered(t3.threads);
  const first = await workerAtWork(world, input);
  await expect.poll(reads).toBe(1);
  const second = await resultReleasedToSecondWorker(world, await resultReported(world, first));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(writes).toEqual(["EASEL-1 · Improve search"]);

  // Act
  await fixture.reopen();
  await fixture.f.reconcileRuns();

  // Assert
  const group = { id: first.runId, name: "EASEL-1 · Improve search" };
  await expect.poll(() => t3.threads.groups.get(second.threadId)).toEqual(group);
  await expect.poll(() => t3.threads.threadTitle(second.threadId)).toBe(compactSecondTitle);
  await expect.poll(() => t3.threads.threadTitle(first.threadId)).toBe(compactTitle);
  await fixture.f.awaitWorkerTitles();
  expect(writes).toEqual(["EASEL-1 · Improve search", "EASEL-1 · Improve search"]);
  expect(t3.threads.groups.get(first.threadId)).toEqual(group);
});

it("a Subflow Worker bound while a sibling's group confirmation holds its Run's group work is grouped and compacted after a restart", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  const { f, t3, input, agent, world } = fixture;
  t3.contract.support.threadGroups = true;
  const child = await savedFlow(f, { name: "Review", graph: reviewPanelGraph(agent.id) });
  const parent = await savedFlow(f, {
    name: "Release",
    graph: { ...placingGraph(child.id), connections: [toEnding("inner-0", "approved", "done")] },
  });
  const writes = recordedGroupWrites(t3.threads);
  const reads = firstGroupReadUnanswered(t3.threads);
  const started = assertOk(await f.startRun({ ...input, flowId: parent.id }));
  const run = await observeFor(
    "both nested workers",
    world,
    started.id,
    (detail) => subflowWorkers(detail).length === 2,
  );
  await expect.poll(reads).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(writes).toHaveLength(1);
  const threads = subflowWorkers(run).map((block) => block.threadId!);

  // Act
  await fixture.reopen();
  await fixture.f.reconcileRuns();

  // Assert
  const group = { id: started.id, name: "EASEL-1 · Improve search" };
  await expect.poll(() => threads.map((id) => t3.threads.groups.get(id))).toEqual([group, group]);
  await expect
    .poll(() =>
      threads
        .map((id) => t3.threads.threadTitle(id))
        .every((title) => /^[^·]+ · EASEL-1 · Inner 0 #1$/u.test(title ?? "")),
    )
    .toBe(true);
  expect(writes).toHaveLength(2);
});

it("a Worker recovered after a lost launch reply while an earlier Worker's group confirmation holds its Run's group work is grouped after a restart", async (c) => {
  // Arrange
  const fixture = await prepared(c, handoffFlow);
  const { f, t3, world, input } = fixture;
  t3.contract.support.threadGroups = true;
  const reads = firstGroupReadUnanswered(t3.threads);
  const first = await workerAtWork(world, input);
  await expect.poll(reads).toBe(1);
  t3.threads.loseLaunchReply = true;
  await resultReported(world, first);
  await f.reconcileRuns();
  await expect.poll(() => t3.threads.launches.size).toBe(2);
  t3.threads.loseLaunchReply = false;
  await f.reconcileRuns();
  const second = [...t3.threads.launches.values()][1]!.reference.threadId;
  await expect
    .poll(async () => assertOk(await f.getRun(first.runId)).blocks.map((block) => block.threadId))
    .toContain(second);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Act
  await fixture.reopen();
  await fixture.f.reconcileRuns();

  // Assert
  await expect
    .poll(() => t3.threads.groups.get(second))
    .toEqual({ id: first.runId, name: "EASEL-1 · Improve search" });
  await expect.poll(() => t3.threads.threadTitle(second)).toBe(compactSecondTitle);
  expect(t3.threads.launchCalls).toBe(2);
});
