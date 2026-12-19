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

export function canCompactIn(snapshot: T3ContractSnapshot, target: T3EnvironmentTarget) {
  return (
    snapshot.answered &&
    snapshot.support.threadGroups &&
    snapshot.support.rename.supported &&
    sameT3Environment(snapshot.environment, target)
  );
}

export function groupConfirmed(
  t3: T3Threads,
  target: T3EnvironmentTarget,
  threadId: string,
  runId: string,
) {
  return Effect.tryPromise(() => t3.readGroup(target, threadId)).pipe(
    Effect.map((group) => group?.id === runId),
    Effect.orElseSucceed(() => false),
  );
}

export function openWorkerGroups(store: RunStore, t3: T3Threads, snapshots: ContractSnapshots) {
  const assigning = new Map<string, Promise<void>>();
  const compactWhen = (
    runId: string,
    target: T3EnvironmentTarget,
    threadId: string,
    confirmed: Effect.Effect<boolean>,
  ) =>
    Effect.gen(function* () {
      if (!canCompactIn(yield* snapshots.latest(), target)) return;
      if (!(yield* store.compactWorkerTitleEligible(runId, threadId))) return;
      if (!(yield* confirmed)) return;
      yield* store.requestCompactWorkerTitle(runId, threadId);
    }).pipe(Effect.ignore);
  const assign: AssignWorkerGroup = (run, threadId, title) => {
    const target = runTarget(run);
    const pending = Promise.resolve()
      .then(() =>
        t3.setGroup(target, threadId, {
          id: run.id,
          name: workerGroupName(run.number, title),
        }),
      )
      .then(() =>
        Effect.runPromise(
          compactWhen(run.id, target, threadId, groupConfirmed(t3, target, threadId, run.id)),
        ),
      )
      .catch(() => undefined)
      .finally(() => assigning.delete(threadId));
    assigning.set(threadId, pending);
  };
  function sync(id: string) {
    return Effect.gen(function* () {
      const members = yield* store.workerGroupMembers(id);
      const target = members[0];
      if (!target) return;
      const snapshot = yield* snapshots.fresh();
      if (!snapshot.support.threadGroups || !sameT3Environment(snapshot.environment, target))
        return;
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
        ({ threadId }) =>
          Effect.gen(function* () {
            const pending = assigning.get(threadId);
            if (pending) yield* Effect.promise(() => pending);
            if (!(yield* supported())) return;
            const current = yield* Effect.tryPromise(() => t3.readGroup(target, threadId));
            if (current?.id !== id) return;
            yield* compactWhen(id, target, threadId, Effect.succeed(true));
            if (current.name === name || !(yield* supported())) return;
            yield* Effect.tryPromise(() => t3.setGroup(target, threadId, { id, name }));
          }).pipe(Effect.ignore),
        { concurrency: 4, discard: true },
      );
    }).pipe(Effect.ignore);
  }
  return { assign, sync };
}
