import { runNumberText } from "@agent-easel/contracts";
import * as Effect from "effect/Effect";
import type { ContractSnapshots } from "../connection.ts";
import { makeOperationLanes } from "../operation-lanes.ts";
import type { T3Threads } from "../t3/threads.ts";
import type { GroupingIn, RunStore } from "./run-store/run-store.ts";
import { runTarget, type RunRow } from "./runner-types.ts";
import { isT3Refusal, sameT3Environment, type T3EnvironmentTarget } from "../t3/connection.ts";
import type { T3ContractSnapshot } from "../t3/contract.ts";

function workerGroupName(number: number, title: string) {
  const prefix = runNumberText(number);
  const label = title.replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (!label) return prefix;
  return `${prefix} · ${label}`
    .slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
}

export type AssignWorkerGroup = (run: RunRow, threadId: string) => void;

function groupsReadableIn(snapshot: T3ContractSnapshot, target: T3EnvironmentTarget) {
  return (
    snapshot.answered &&
    snapshot.support.threadGroups &&
    sameT3Environment(snapshot.environment, target)
  );
}

function lossSeenWhileReady(snapshot: T3ContractSnapshot, target: T3EnvironmentTarget) {
  const seen = snapshot.lastReadyGrouping;
  return seen !== null && !seen.supported && sameT3Environment(seen.environment, target);
}

export function groupingIn(snapshot: T3ContractSnapshot): GroupingIn {
  return (target) => {
    if (snapshot.answered && sameT3Environment(snapshot.environment, target))
      return snapshot.support.threadGroups ? "supported" : "lost";
    return lossSeenWhileReady(snapshot, target) ? "lost" : "unknown";
  };
}

export function canCompactIn(snapshot: T3ContractSnapshot, target: T3EnvironmentTarget) {
  return groupsReadableIn(snapshot, target) && snapshot.support.rename.supported;
}

type GroupMembership = "member" | "other-group" | "ungrouped" | "unknown";

function leftRunGroup(found: GroupMembership) {
  return found === "other-group" || found === "ungrouped";
}

function readMembership(
  t3: T3Threads,
  target: T3EnvironmentTarget,
  threadId: string,
  runId: string,
): Effect.Effect<GroupMembership> {
  return Effect.tryPromise(() => t3.readGroup(target, threadId)).pipe(
    Effect.map((group): GroupMembership =>
      group?.id === runId ? "member" : group === null ? "ungrouped" : "other-group",
    ),
    Effect.orElseSucceed((): GroupMembership => "unknown"),
  );
}

export function membershipNow(
  t3: T3Threads,
  snapshots: ContractSnapshots,
  target: T3EnvironmentTarget,
  threadId: string,
  runId: string,
) {
  return Effect.gen(function* () {
    if (!groupsReadableIn(yield* snapshots.latest(), target)) return "unknown" as const;
    return yield* readMembership(t3, target, threadId, runId);
  });
}

export function openWorkerGroups(store: RunStore, t3: T3Threads, snapshots: ContractSnapshots) {
  const lanes = makeOperationLanes();
  const activeAssignments = new Set<string>();
  const assignmentObservers = new Map<string, Set<{ touched: boolean }>>();
  const assignmentKey = (runId: string, threadId: string) => `${runId}\0${threadId}`;
  const groupsSupported = (contextId: string | null, target: T3EnvironmentTarget) =>
    Effect.map(
      snapshots.latest(),
      (latest) =>
        latest.support.threadGroups &&
        latest.contextId === contextId &&
        sameT3Environment(latest.environment, target),
    );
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
      if (leftRunGroup(found)) yield* store.leaveWorkerGroup(runId, threadId);
    }).pipe(Effect.ignore);
  const writeGroup = (
    runId: string,
    target: T3EnvironmentTarget,
    threadId: string,
    initial: boolean,
  ) =>
    Effect.gen(function* () {
      const { contextId } = yield* snapshots.latest();
      if (!contextId) return false;
      const authority = yield* store.groupWriteAuthority(runId, contextId);
      if (!authority) return false;
      let claimed = false;
      let possiblyAppliedSends = 0;
      let lastSendAuthorized = false;
      const authorizeDispatch = Effect.gen(function* () {
        lastSendAuthorized = false;
        if (!initial) {
          const found = yield* readMembership(t3, target, threadId, runId);
          if (leftRunGroup(found)) yield* store.leaveWorkerGroup(runId, threadId);
          if (found !== "member") return false;
        }
        const allowed = yield* store.authorizeGroupWrite(
          runId,
          threadId,
          contextId,
          initial && !claimed,
          groupsSupported(contextId, target),
        );
        if (!allowed) return false;
        if (initial) claimed = true;
        possiblyAppliedSends += 1;
        lastSendAuthorized = true;
        return true;
      });
      const lastSendRefused = Effect.gen(function* () {
        if (!lastSendAuthorized) return;
        lastSendAuthorized = false;
        possiblyAppliedSends -= 1;
        const earlierSendMayHaveApplied = possiblyAppliedSends > 0;
        if (!claimed || earlierSendMayHaveApplied) return;
        claimed = false;
        yield* store.releaseGroupAssignment(runId, threadId);
      });
      yield* Effect.tryPromise({
        try: (signal) =>
          t3.setGroup(
            {
              endpoint: target.endpoint,
              authorizationIdentity: authority.authorizationIdentity,
              signal,
              authorizeDispatch: () => Effect.runPromise(authorizeDispatch),
              refuseDispatch: () => Effect.runPromise(lastSendRefused),
            },
            threadId,
            { id: runId, name: workerGroupName(authority.number, authority.title) },
          ),
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) => (isT3Refusal(error) ? lastSendRefused : Effect.void)),
        Effect.timeout("20 seconds"),
      );
      return true;
    });
  const confirmMembership = (runId: string, target: T3EnvironmentTarget, threadId: string) =>
    Effect.gen(function* () {
      const observedBefore = yield* store.workerGroupOtherObservedRevision(runId, threadId);
      const found = yield* membershipNow(t3, snapshots, target, threadId, runId);
      if (leftRunGroup(found)) yield* store.leaveWorkerGroup(runId, threadId);
      if (found !== "member") return;
      yield* store.markWorkerGroupAssigned(runId, threadId, {
        verifiedObservation: observedBefore,
      });
      yield* compactWhen(runId, target, threadId, Effect.succeed("member"));
    });
  const assignNow = (runId: string, target: T3EnvironmentTarget, threadId: string) => {
    const key = assignmentKey(runId, threadId);
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        activeAssignments.add(key);
        for (const observer of assignmentObservers.get(key) ?? []) observer.touched = true;
      }),
      () =>
        Effect.gen(function* () {
          const wrote = yield* writeGroup(runId, target, threadId, true);
          if (!wrote) return;
          yield* store.markWorkerGroupAssigned(runId, threadId);
          if (yield* store.groupAssignmentUnconfirmed(runId, threadId))
            return yield* confirmMembership(runId, target, threadId);
          yield* compactWhen(runId, target, threadId, readMembership(t3, target, threadId, runId));
        }),
      () =>
        Effect.sync(() => {
          activeAssignments.delete(key);
        }),
    );
  };
  const assign: AssignWorkerGroup = (run, threadId) => {
    void Effect.runPromise(
      lanes.serial(run.id, () => assignNow(run.id, runTarget(run), threadId).pipe(Effect.ignore)),
    ).catch(() => undefined);
  };
  function sync(id: string) {
    return lanes
      .serial(id, () =>
        Effect.gen(function* () {
          const owed = yield* store.owedGroupSync(id);
          const settleRestoration =
            owed.restore === undefined
              ? Effect.void
              : store.settleGroupRestoration(id, owed.restore);
          const members = yield* store.workerGroupMembers(id);
          const target = members[0];
          if (!target) {
            if (owed.header !== undefined) yield* store.settleGroupSync(id, owed.header);
            yield* settleRestoration;
            return;
          }
          const snapshot = yield* snapshots.fresh();
          if (!sameT3Environment(snapshot.environment, target)) return;
          if (!snapshot.support.threadGroups) {
            if (!snapshot.answered || owed.restore === undefined) return;
            yield* store.restoreFullWorkerTitles(id);
            yield* settleRestoration;
            return;
          }
          yield* settleRestoration;
          const name = workerGroupName(target.number, target.title);
          const supported = groupsSupported(snapshot.contextId, target);
          let complete = true;
          yield* Effect.forEach(
            members,
            ({ threadId, awaitingAssignment, dispatched }) =>
              Effect.gen(function* () {
                if (!(yield* supported)) return yield* Effect.fail("unsupported");
                const observedBefore = yield* store.workerGroupOtherObservedRevision(id, threadId);
                const current = yield* Effect.tryPromise(() => t3.readGroup(target, threadId));
                if (awaitingAssignment && current === null)
                  return yield* assignNow(id, target, threadId);
                if (current?.id !== id) {
                  if (current !== null || dispatched) yield* store.leaveWorkerGroup(id, threadId);
                  return;
                }
                yield* store.markWorkerGroupAssigned(id, threadId, {
                  verifiedObservation: observedBefore,
                });
                yield* compactWhen(id, target, threadId, Effect.succeed("member"));
                if (current.name === name) return;
                if (!(yield* supported)) return yield* Effect.fail("unsupported");
                yield* writeGroup(id, target, threadId, false);
              }).pipe(
                Effect.catch(() =>
                  Effect.sync(() => {
                    complete = false;
                  }),
                ),
              ),
            { concurrency: 4, discard: true },
          );
          if (complete && owed.header !== undefined) yield* store.settleGroupSync(id, owed.header);
        }),
      )
      .pipe(Effect.ignore);
  }
  const confirmSentAssignment = (runId: string, target: T3EnvironmentTarget, threadId: string) =>
    lanes
      .serial(runId, () =>
        Effect.gen(function* () {
          if (!(yield* store.groupAssignmentUnconfirmed(runId, threadId))) return;
          yield* confirmMembership(runId, target, threadId);
        }),
      )
      .pipe(Effect.ignore);
  const resumeInterruptedConfirmations = Effect.gen(function* () {
    const owing = yield* store.runsOwingGroupWork();
    if (!owing.length) return true;
    if (!(yield* snapshots.fresh()).answered) return false;
    yield* Effect.forEach(owing, sync, { concurrency: 4, discard: true });
    return true;
  }).pipe(Effect.orElseSucceed(() => false));
  const observeAssignmentSettled = <A, E, R>(
    runId: string,
    threadId: string,
    effect: Effect.Effect<A, E, R>,
  ) => {
    const key = assignmentKey(runId, threadId);
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const observer = { touched: activeAssignments.has(key) };
        let observers = assignmentObservers.get(key);
        if (!observers) {
          observers = new Set();
          assignmentObservers.set(key, observers);
        }
        observers.add(observer);
        return observer;
      }),
      (observer) =>
        Effect.map(effect, (value) => ({
          value,
          assignmentSettled: !observer.touched && !activeAssignments.has(key),
        })),
      (observer) =>
        Effect.sync(() => {
          const observers = assignmentObservers.get(key);
          if (!observers) return;
          observers.delete(observer);
          if (observers.size === 0) assignmentObservers.delete(key);
        }),
    );
  };
  return {
    assign,
    sync,
    confirmSentAssignment,
    observeAssignmentSettled,
    resumeInterruptedConfirmations,
  };
}
