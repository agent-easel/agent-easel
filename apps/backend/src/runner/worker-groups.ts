import * as Effect from "effect/Effect";
import type { ContractSnapshots } from "../connection.ts";
import type { T3Threads } from "../t3/threads.ts";
import type { RunStore } from "./run-store/run-store.ts";
import { runTarget, type RunRow } from "./runner-types.ts";
import { sameT3Environment } from "../t3/connection.ts";

function workerGroupName(number: number, title: string) {
  const prefix = `EASEL-${number}`;
  const label = title.replace(/\s+/gu, " ").trim();
  if (!label) return prefix;
  return `${prefix} · ${label}`
    .slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
}

export type AssignWorkerGroup = (run: RunRow, threadId: string, title: string) => void;

export function openWorkerGroups(store: RunStore, t3: T3Threads, snapshots: ContractSnapshots) {
  // A rename must observe the initial assignment even when its MCP receipt is delayed.
  const assigning = new Map<string, Promise<void>>();
  const assign: AssignWorkerGroup = (run, threadId, title) => {
    const pending = Promise.resolve()
      .then(() =>
        t3.setGroup(runTarget(run), threadId, {
          id: run.id,
          name: workerGroupName(run.number, title),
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
            if (current?.id !== id || current.name === name || !(yield* supported())) return;
            yield* Effect.tryPromise(() => t3.setGroup(target, threadId, { id, name }));
          }).pipe(Effect.ignore),
        { concurrency: 4, discard: true },
      );
    }).pipe(Effect.ignore);
  }
  return { assign, sync };
}
