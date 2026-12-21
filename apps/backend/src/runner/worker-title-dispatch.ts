import { canCompactIn, membershipNow, openWorkerGroups } from "./worker-groups.ts";
import * as Latch from "effect/Latch";
import type { LiveChanges } from "../live-changes.ts";
import { recoverOperation } from "./runner-effects.ts";
import * as Effect from "effect/Effect";
import type { ContractSnapshots } from "../connection.ts";
import type { T3ContractSnapshot } from "../t3/contract.ts";
import type { T3Threads } from "../t3/threads.ts";
import { sameT3Environment } from "../t3/connection.ts";
import type { RunStore, TitleKind } from "./run-store/run-store.ts";

function canRename(snapshot: T3ContractSnapshot, contextId: string) {
  return snapshot.answered && snapshot.contextId === contextId && snapshot.support.rename.supported;
}

type RenameCapability = { contextId: string; includeEnvironmentId: boolean };

type WorkerGroupConfirmation = Pick<
  ReturnType<typeof openWorkerGroups>,
  "confirmSentAssignment" | "assignmentInFlight" | "assignmentStarts"
>;

type TitleSyncClaim = NonNullable<Effect.Success<ReturnType<RunStore["claimWorkerTitleSync"]>>>;

function confirmObservedMember(
  store: RunStore,
  snapshots: ContractSnapshots,
  claimed: TitleSyncClaim,
  verifiedObservation: number,
) {
  return Effect.gen(function* () {
    yield* store.markWorkerGroupAssigned(claimed.runId, claimed.threadId, {
      verifiedObservation,
    });
    const updated = yield* store.workerTitleGroupMembership(claimed);
    if (updated === "assigned" && canCompactIn(yield* snapshots.latest(), claimed))
      yield* store.requestCompactWorkerTitle(claimed.runId, claimed.threadId);
    return {
      recorded: updated,
      found:
        updated === "left"
          ? ("elsewhere" as const)
          : updated === "other-observed"
            ? ("unsettled" as const)
            : ("member" as const),
    };
  });
}

function leaveIfClaimed(store: RunStore, claimed: TitleSyncClaim) {
  return Effect.gen(function* () {
    const left = yield* store.leaveWorkerGroup(claimed.runId, claimed.threadId, {
      onlyIfClaimed: true,
    });
    return left || (yield* store.workerTitleGroupMembership(claimed)) === "left";
  });
}

function settleUnconfirmedAbsence(
  store: RunStore,
  claimed: TitleSyncClaim,
  found: "other-group" | "ungrouped",
  assignmentSettled: boolean,
) {
  return Effect.gen(function* () {
    if (assignmentSettled) {
      if (found === "other-group") {
        yield* store.leaveWorkerGroup(claimed.runId, claimed.threadId);
        return "elsewhere" as const;
      }
      return (yield* leaveIfClaimed(store, claimed))
        ? ("elsewhere" as const)
        : ("unsettled" as const);
    }
    if (found === "other-group")
      yield* store.observeOtherWorkerGroup(claimed.runId, claimed.threadId);
    return "unsettled" as const;
  });
}

function syncWorkerTitle(
  store: RunStore,
  t3: T3Threads,
  snapshots: ContractSnapshots,
  groups: WorkerGroupConfirmation,
  runId: string,
  record: { readonly id: string; readonly kind: TitleKind },
  capability: RenameCapability,
) {
  return Effect.gen(function* () {
    const claimed = yield* store.claimWorkerTitleSync(runId, record, capability.contextId);
    if (!claimed) return false;
    const settleSentAssignment = Effect.gen(function* () {
      const recorded = yield* store.workerTitleGroupMembership(claimed);
      if (recorded === "unconfirmed" || recorded === "other-observed")
        yield* groups.confirmSentAssignment(claimed.runId, claimed, claimed.threadId);
    });
    const recheckGroupMembership = Effect.gen(function* () {
      const recorded = yield* store.workerTitleGroupMembership(claimed);
      if (recorded === "left") return { recorded, found: "elsewhere" as const };
      if (!claimed.compact && recorded === null) return { recorded, found: undefined };
      const observedBeforeRead = yield* store.workerGroupOtherObservedRevision(
        claimed.runId,
        claimed.threadId,
      );
      const inFlightBeforeRead = groups.assignmentInFlight(claimed.runId, claimed.threadId);
      const startedBeforeRead = groups.assignmentStarts(claimed.runId, claimed.threadId);
      const found = yield* membershipNow(t3, snapshots, claimed, claimed.threadId, claimed.runId);
      if (found === "unknown") return { recorded, found };
      const unconfirmed = recorded === "unconfirmed" || recorded === "other-observed";
      if (found === "member") {
        return unconfirmed
          ? yield* confirmObservedMember(store, snapshots, claimed, observedBeforeRead)
          : { recorded, found };
      }
      if (!unconfirmed) {
        yield* store.leaveWorkerGroup(claimed.runId, claimed.threadId);
        return { recorded, found: "elsewhere" as const };
      }
      const assignmentSettled =
        !inFlightBeforeRead &&
        !groups.assignmentInFlight(claimed.runId, claimed.threadId) &&
        groups.assignmentStarts(claimed.runId, claimed.threadId) === startedBeforeRead;
      return {
        recorded,
        found: yield* settleUnconfirmedAbsence(store, claimed, found, assignmentSettled),
      };
    });
    yield* settleSentAssignment;
    const before = yield* recheckGroupMembership;
    if (before.found === "elsewhere") return false;
    if (
      claimed.compact &&
      !(canCompactIn(yield* snapshots.latest(), claimed) && before.found === "member")
    )
      return yield* store.abandonCompactWorkerTitle(claimed);
    const renameSupported = Effect.map(
      snapshots.latest(),
      (latest) =>
        canRename(latest, claimed.contextId) &&
        latest.support.rename.includeEnvironmentId === capability.includeEnvironmentId &&
        (!claimed.compact || canCompactIn(latest, claimed)),
    );
    const authorizeDispatch = Effect.gen(function* () {
      const { recorded, found } = yield* recheckGroupMembership;
      if (found === "elsewhere" || found === "unsettled") return false;
      if (recorded === "other-observed" && found !== "member") return false;
      if (claimed.compact && found !== "member") return false;
      return yield* store.authorizeWorkerTitleDispatch(claimed, recorded, renameSupported);
    });
    const disposition = yield* Effect.promise((signal) =>
      t3
        .renameThread(
          {
            endpoint: claimed.endpoint,
            authorizationIdentity: claimed.authorizationIdentity,
            signal,
            refuseDispatch: () => Effect.runPromise(store.refuseWorkerTitleDispatch(claimed)),
            authorizeDispatch: () => Effect.runPromise(authorizeDispatch),
          },
          {
            threadId: claimed.threadId,
            title: claimed.title,
            clientRequestId: claimed.requestId,
            ...(capability.includeEnvironmentId ? { environmentId: claimed.environmentId } : {}),
          },
        )
        .catch(() => ({ kind: "unavailable" as const })),
    ).pipe(
      Effect.interruptible,
      Effect.timeout("15 seconds"),
      Effect.catchTag("TimeoutError", () => Effect.succeed({ kind: "unavailable" as const })),
    );
    yield* settleSentAssignment;
    if (disposition.kind === "acknowledged") {
      const after = yield* recheckGroupMembership;
      if (after.found === "unsettled") yield* settleSentAssignment;
    }
    return yield* store.recordWorkerTitleSync(claimed, disposition.kind);
  });
}

export const openWorkerTitleDispatch = Effect.fn("WorkerTitles.open")(function* (
  store: RunStore,
  t3: T3Threads,
  snapshots: ContractSnapshots,
  changes: LiveChanges,
) {
  const dirty = new Set<string>();
  const pending = new Map<
    string,
    { capability: RenameCapability; bindings: Map<string, TitleKind> }
  >();
  const active = new Map<string, string>();
  const slots = (id: string) =>
    Math.min(4 - [...active.values()].filter((runId) => runId === id).length, 8 - active.size);
  const wake = Latch.makeUnsafe(false);
  const idle = Latch.makeUnsafe(true);
  const queue = (id: string) => {
    dirty.add(id);
    idle.closeUnsafe();
    wake.openUnsafe();
  };
  const groups = openWorkerGroups(store, t3, snapshots);
  const syncingGroups = new Set<string>();
  const groupChanges = new Set<string>();
  let interruptedConfirmations: "owed" | "requested" | "running" | "done" = "owed";
  yield* changes.onRunChanged((id, groupsChanged) => {
    if (groupsChanged) groupChanges.add(id);
    queue(id);
  });
  const dispatchGroups = Effect.gen(function* () {
    if (interruptedConfirmations === "requested") {
      interruptedConfirmations = "running";
      yield* groups.resumeInterruptedConfirmations.pipe(
        Effect.tap((done) =>
          Effect.sync(() => {
            interruptedConfirmations = done ? "done" : "owed";
          }),
        ),
        Effect.forkChild,
      );
    }
    for (const id of groupChanges) {
      if (syncingGroups.has(id)) continue;
      groupChanges.delete(id);
      syncingGroups.add(id);
      yield* groups.sync(id).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            syncingGroups.delete(id);
            if (groupChanges.has(id)) wake.openUnsafe();
          }),
        ),
        Effect.forkChild,
      );
    }
  });
  const worker = yield* Effect.forkScoped(
    Effect.forever(
      Effect.gen(function* () {
        yield* wake.await;
        wake.closeUnsafe();
        yield* dispatchGroups;
        for (const id of new Set([...dirty, ...pending.keys()])) {
          if (!slots(id)) continue;

          const warn = () =>
            Effect.logWarning("Worker title synchronization failed", { runId: id });
          if (dirty.delete(id)) {
            pending.delete(id);
            yield* recoverOperation(
              Effect.gen(function* () {
                const due = yield* store.dueWorkerTitleSyncs(id);
                const first = due[0];
                if (!first) return;
                const snapshot = yield* snapshots.fresh();
                if (
                  !snapshot.contextId ||
                  !snapshot.support.rename.supported ||
                  !sameT3Environment(snapshot.environment, first)
                )
                  return;
                pending.set(id, {
                  capability: {
                    contextId: snapshot.contextId,
                    includeEnvironmentId: snapshot.support.rename.includeEnvironmentId,
                  },
                  bindings: new Map(due.map((item) => [item.id, item.kind])),
                });
              }),
              warn,
            );
          }

          const work = pending.get(id);
          if (!work) continue;
          const batch = [...work.bindings]
            .filter(([record]) => !active.has(record))
            .slice(0, slots(id));
          for (const [record, kind] of batch) {
            work.bindings.delete(record);
            active.set(record, id);
            yield* recoverOperation(
              syncWorkerTitle(
                store,
                t3,
                snapshots,
                groups,
                id,
                { id: record, kind },
                work.capability,
              ),
              () => warn().pipe(Effect.as(false)),
            ).pipe(
              Effect.onExit((exit) =>
                Effect.sync(() => {
                  active.delete(record);
                  if (exit._tag === "Success" && exit.value) queue(id);
                  else wake.openUnsafe();
                }),
              ),
              Effect.forkChild,
            );
          }
          if (!work.bindings.size) pending.delete(id);
        }
        if (!active.size && !dirty.size && !pending.size) idle.openUnsafe();
      }),
    ),
  );
  return {
    worker,
    queue,
    idle,
    assignGroup: groups.assign,
    resumeInterruptedGroupConfirmations: () => {
      if (interruptedConfirmations !== "owed") return;
      interruptedConfirmations = "requested";
      wake.openUnsafe();
    },
  };
});
