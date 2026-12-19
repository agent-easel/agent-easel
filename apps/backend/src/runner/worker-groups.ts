import * as Effect from "effect/Effect";
import type { ContractSnapshots } from "../connection.ts";
import type { T3Threads } from "../t3/threads.ts";
import type { RunStore } from "./run-store/run-store.ts";
import { runTarget, type RunRow } from "./runner-types.ts";
import { sameT3Environment, type T3EnvironmentTarget } from "../t3/connection.ts";
import type { T3ContractSnapshot } from "../t3/contract.ts";

function workerGroupName(number: number, title: string) {
  const prefix = `EASEL-${number}`;
  const label = title.replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (!label) return prefix;
  return `${prefix} · ${label}`
    .slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
}

export type AssignWorkerGroup = (run: RunRow, threadId: string, title: string) => void;

export function groupsReadableIn(snapshot: T3ContractSnapshot, target: T3EnvironmentTarget) {
  return (
    snapshot.answered &&
    snapshot.support.threadGroups &&
    sameT3Environment(snapshot.environment, target)
  );
}

export function canCompactIn(snapshot: T3ContractSnapshot, target: T3EnvironmentTarget) {
  return groupsReadableIn(snapshot, target) && snapshot.support.rename.supported;
}

export type GroupMembership = "member" | "elsewhere" | "unknown";

export function readMembership(
  t3: T3Threads,
  target: T3EnvironmentTarget,
  threadId: string,
  runId: string,
): Effect.Effect<GroupMembership> {
  return Effect.tryPromise(() => t3.readGroup(target, threadId)).pipe(
    Effect.map((group): GroupMembership => (group?.id === runId ? "member" : "elsewhere")),
    Effect.orElseSucceed((): GroupMembership => "unknown"),
  );
}

export function openWorkerGroups(store: RunStore, t3: T3Threads, snapshots: ContractSnapshots) {
  const assigning = new Map<string, Promise<void>>();
  const compactWhen = (
    runId: string,
    target: T3EnvironmentTarget,
    threadId: string,
    membership: Effect.Effect<GroupMembership>,
  ) =>
    Effect.gen(function* () {
      if (!canCompactIn(yield* snapshots.latest(), target)) return;
      if (!(yield* store.compactWorkerTitleEligible(runId, threadId))) return;
      const found = yield* membership;
      if (found === "member") yield* store.requestCompactWorkerTitle(runId, threadId);
      if (found === "elsewhere") yield* store.leaveWorkerGroup(runId, threadId);
    }).pipe(Effect.ignore);
  const writeGroupUnlessArchived = (
    runId: string,
    target: T3EnvironmentTarget,
    threadId: string,
    group: { readonly id: string; readonly name: string },
  ) =>
    Effect.gen(function* () {
      if (!(yield* store.groupWritesAllowed(runId))) return false;
      yield* Effect.tryPromise(() => t3.setGroup(target, threadId, group));
      return true;
    });
  const assign: AssignWorkerGroup = (run, threadId, title) => {
    const target = runTarget(run);
    const group = { id: run.id, name: workerGroupName(run.number, title) };
    const pending = Effect.runPromise(
      Effect.gen(function* () {
        if (!(yield* writeGroupUnlessArchived(run.id, target, threadId, group))) return;
        yield* store.markWorkerGroupAssigned(run.id, threadId);
        yield* compactWhen(run.id, target, threadId, readMembership(t3, target, threadId, run.id));
      }),
    )
      .catch(() => undefined)
      .finally(() => assigning.delete(threadId));
    assigning.set(threadId, pending);
  };
  function sync(id: string) {
    return Effect.gen(function* () {
      const members = yield* store.workerGroupMembers(id);
      const target = members[0];
      if (!target) return false;
      const snapshot = yield* snapshots.fresh();
      if (!sameT3Environment(snapshot.environment, target)) return false;
      if (!snapshot.support.threadGroups)
        return snapshot.answered && (yield* store.restoreFullWorkerTitles(id));
      const name = workerGroupName(target.number, target.title);
      const supported = () =>
        Effect.map(
          snapshots.latest(),
          (latest) =>
            latest.support.threadGroups &&
            latest.contextId === snapshot.contextId &&
            sameT3Environment(latest.environment, target),
        );
      yield* Effect.forEach(
        members,
        ({ threadId, unassigned }) =>
          Effect.gen(function* () {
            const pending = assigning.get(threadId);
            if (pending) yield* Effect.promise(() => pending);
            if (!(yield* supported())) return;
            const current = yield* Effect.tryPromise(() => t3.readGroup(target, threadId));
            if (unassigned && current === null) {
              if (!(yield* writeGroupUnlessArchived(id, target, threadId, { id, name }))) return;
              yield* store.markWorkerGroupAssigned(id, threadId);
              return yield* compactWhen(
                id,
                target,
                threadId,
                readMembership(t3, target, threadId, id),
              );
            }
            if (current?.id !== id) return yield* store.leaveWorkerGroup(id, threadId);
            yield* compactWhen(id, target, threadId, Effect.succeed("member"));
            if (current.name === name || !(yield* supported())) return;
            yield* writeGroupUnlessArchived(id, target, threadId, { id, name });
          }).pipe(Effect.ignore),
        { concurrency: 4, discard: true },
      );
      return false;
    }).pipe(Effect.orElseSucceed(() => false));
  }
  const resumeInterruptedConfirmations = Effect.gen(function* () {
    const unconfirmed = yield* store.unconfirmedWorkerGroups();
    const unassigned = yield* store.runsWithUnassignedTitleThreads();
    if (!unconfirmed.length && !unassigned.length) return true;
    if (!(yield* snapshots.fresh()).answered) return false;
    yield* Effect.forEach(unassigned, ({ runId }) => sync(runId), {
      concurrency: 4,
      discard: true,
    });
    yield* Effect.forEach(
      unconfirmed,
      (member) =>
        compactWhen(
          member.runId,
          member,
          member.threadId,
          readMembership(t3, member, member.threadId, member.runId),
        ),
      { concurrency: 4, discard: true },
    );
    return true;
  }).pipe(Effect.orElseSucceed(() => false));
  return { assign, sync, resumeInterruptedConfirmations };
}
