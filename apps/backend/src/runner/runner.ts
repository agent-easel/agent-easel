import { openBlockTools } from "./runner-block-tools.ts";
import { settleRecoveries } from "./runner-recovery-settlement.ts";
import { releaseContinuationResults } from "./handoff-release.ts";
import { openRunNavigation } from "./run-navigation.ts";
import type { FactoryOperations, Result } from "@agent-easel/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Semaphore from "effect/Semaphore";
import type { EffectOperations } from "../effect-operations.ts";
import type { GitHubAdapter } from "../adapters/github.ts";
import type { GitAdapter } from "../adapters/git.ts";
import type { ExecutionFailureReason, T3Threads } from "../t3/threads.ts";
import type { T3ContractSnapshot } from "../t3/contract.ts";
import type { ContractSnapshots } from "../connection.ts";
import { failure } from "../result.ts";
import {
  runConnected,
  runTarget,
  type BlockRow,
  type RunnerOptions,
  type RunRow,
} from "./runner-types.ts";
import {
  DELIVERY_AUTHORIZATION_REQUIRED,
  openRunStore,
  queryPageLimit,
} from "./run-store/run-store.ts";
import { openRunnerDispatch } from "./runner-dispatch.ts";
import { advanceInvocations } from "./runner-invocations.ts";
import { openRunnerStart, type StartAuthorization } from "./runner-start.ts";
import { openRunnerSettle } from "./runner-settle.ts";
import { openRunActions } from "./run-actions.ts";
import { openOwnedThreads } from "./owned-thread.ts";
import { makeOperationLanes } from "../operation-lanes.ts";
import { recoverOperation } from "./runner-effects.ts";
import { bindRunWorkspace } from "./run-workspace-binding.ts";
import { readWorkerThread } from "./worker-thread.ts";
import { makeWaitTimers } from "./runner-wait-timers.ts";
import { openWorkerTitleDispatch } from "./worker-title-dispatch.ts";
import type { LiveChanges } from "../live-changes.ts";
import type { RunImages } from "../run-images.ts";
import type { RunnerTitleGeneration } from "../run-titles.ts";
import type { DiagnosticLog } from "../diagnostic-log.ts";

type SharedSnapshot = Effect.Effect<T3ContractSnapshot, unknown>;

/** One scoped Runner owner. Accepted work drains before SQL and ownership are released. */
export const makeRunner = Effect.fn("Runner.make")(function* (
  ops: EffectOperations<FactoryOperations>,
  snapshots: ContractSnapshots,
  /** The Project catalog reconciled under the latest connection check, without checking again. */
  refreshProjects: EffectOperations<FactoryOperations>["recheckProjects"],
  t3: T3Threads,
  git: GitAdapter,
  github: GitHubAdapter,
  owner: { token: string },
  intervalMs: number,
  checkAgent: RunnerOptions["checkAgent"],
  changes: LiveChanges,
  images: RunImages,
  titles: RunnerTitleGeneration,
  diagnosticAttempt: DiagnosticLog["attempt"],
) {
  const freshSnapshot = snapshots.fresh;
  const newSharedSnapshot = Effect.cached(Effect.suspend(freshSnapshot));
  const scope = yield* Effect.scope;
  const store = yield* openRunStore(owner, changes);
  const { readRun: row, getRun, listAttention } = store;
  let closed = false;
  const starts = Semaphore.makeUnsafe(1);
  const sweeps = Semaphore.makeUnsafe(1);
  const closing = Semaphore.makeUnsafe(1);
  const drives = makeOperationLanes();
  const detached = new Set<Fiber.Fiber<unknown, unknown>>();
  let timer: Fiber.Fiber<never, unknown> | undefined;
  const fork = Effect.fn("Runner.fork")(function* (work: Effect.Effect<unknown, unknown>) {
    if (closed) return;
    const fiber = yield* Effect.forkIn(work.pipe(Effect.uninterruptible), scope);
    detached.add(fiber);
    fiber.addObserver(() => detached.delete(fiber));
  });
  const lifecycle = { isClosed: () => closed, drive, fork, getRun, serial: drives.serial };
  const waitTimers = makeWaitTimers(scope, (runId) => fork(drive(runId, "dispatch")));
  const titleDeadlines = makeWaitTimers(scope, (runId) =>
    fork(titles.reconcileTitleGeneration(runId)),
  );
  /** A Run title generation runs beside its Run: its first step now, and a wake-up at its deadline. */
  const followTitleGeneration = (runId: string) =>
    Effect.gen(function* () {
      yield* Effect.forEach(yield* titles.pendingTitleDeadlines(runId), titleDeadlines.schedule, {
        discard: true,
      });
      yield* fork(titles.reconcileTitleGeneration(runId));
    });
  const titleSync = yield* openWorkerTitleDispatch(store, t3, snapshots, changes);
  const { dispatchIntent } = openRunnerDispatch(
    store,
    ops,
    t3,
    checkAgent,
    observe,
    images,
    titleSync.assignGroup,
    waitTimers.schedule,
  );
  const { start, startText, startBlockers, startPreflight } = openRunnerStart(
    store,
    ops,
    freshSnapshot,
    refreshProjects,
    git,
    github,
    lifecycle,
    checkAgent,
    titles.planTitleGeneration,
    followTitleGeneration,
    images,
    diagnosticAttempt,
  );
  const ownedThreads = openOwnedThreads(t3);
  const settlement = openRunnerSettle(store, t3, lifecycle, freshSnapshot, ownedThreads);
  const { settleWhenDone, settleFinishedBlockThreads, advanceSettlement } = settlement;
  const actions = openRunActions({
    store,
    t3,
    ownedThreads,
    lifecycle,
    freshSnapshot,
    cancelWaitTimer: waitTimers.cancel,
    settlement,
    reconcileTitleGeneration: titles.reconcileTitleGeneration,
  });

  /** Observes a Block's worker thread and derives its execution failure, missing report and
   * native-request attention from the shared thread-finished rule. */
  function observe(runRow: RunRow, block: BlockRow, snapshot: T3ContractSnapshot) {
    return recoverOperation(
      Effect.gen(function* () {
        if (!runConnected(runRow, snapshot))
          throw Error("Run's T3 Code environment is unavailable.");
        const before = yield* store.readRun(runRow.id);
        const bound = !!before && (yield* bindRunWorkspace(store, t3, before));
        const run = bound ? yield* store.readRun(runRow.id) : before;
        const current = yield* store.readBlock(runRow.id, block.block_id);
        if (!run || !current?.thread_id) return;
        const worker = yield* Effect.tryPromise(() =>
          readWorkerThread(t3, run, current.thread_id!),
        );
        let failureReason: ExecutionFailureReason | null | undefined;
        if (
          worker.latest?.status === "failed" &&
          !(yield* store.executionFailureChecked(run.id, current.thread_id, worker.latest.runId))
        ) {
          failureReason = yield* Effect.tryPromise(() =>
            t3.readFailureReason(runTarget(run), current.thread_id!, worker.latest!.runId),
          ).pipe(Effect.catch(() => Effect.succeed(null)));
        }
        const scheduled = yield* store.recordWorkerObservation(run, current, worker, failureReason);
        if (scheduled) yield* waitTimers.schedule(scheduled);
      }),
      () => store.markObservationUnavailable(runRow, block.block_id),
    );
  }
  function drive(
    id: string,
    phase: "observe" | "dispatch" | "both" = "both",
    shared?: SharedSnapshot,
  ): Effect.Effect<void, unknown> {
    return drives.serial(id, () => driveWork(id, phase, shared));
  }
  function driveWork(
    id: string,
    phase: "observe" | "dispatch" | "both",
    shared: SharedSnapshot | undefined,
  ) {
    return Effect.gen(function* () {
      const runRow = yield* row(id);
      if (!runRow || runRow.archived_at) return;
      yield* driveBlockWork(runRow, shared ?? (yield* newSharedSnapshot), phase);
      if (phase !== "observe" && (yield* store.awaitingEndingSettlement(id)))
        yield* actions.stopAndSettle(id, { authorization: "flow", reason: "finish" });
    });
  }
  function driveBlockWork(
    runRow: RunRow,
    snapshot: SharedSnapshot,
    phase: "observe" | "dispatch" | "both",
  ) {
    return Effect.gen(function* () {
      const id = runRow.id;
      if (runRow.gate_open && phase !== "dispatch")
        for (const block of yield* store.blocksWithWorkers(id))
          yield* observe((yield* row(id))!, block, yield* snapshot);
      if ((yield* store.owesRequestedReport(id)) && runConnected(runRow, yield* snapshot))
        yield* settleRecoveries(store, lifecycle, t3, id);
      if (phase === "observe") return;
      yield* forwardDueWaits(id);
      const held = yield* store.heldContinuationResults(id);
      if (held.length && runConnected(runRow, yield* snapshot))
        yield* releaseContinuationResults(store, t3, id, held);
      const observed = (yield* row(id)) ?? runRow;
      const attempted = new Set<string>();
      yield* dispatchIntents(observed, snapshot, attempted);
      // Binding the Run worktree during dispatch records the launches that join it.
      const current = yield* row(id);
      if (preparing(observed) && current && !preparing(current))
        yield* dispatchIntents(current, snapshot, attempted);
      if (observed.definitions.subflows?.length) yield* driveInvocations(id, snapshot, attempted);
    });
  }
  function driveInvocations(id: string, snapshot: SharedSnapshot, attempted: Set<string>) {
    return Effect.gen(function* () {
      for (;;) {
        const run = yield* row(id);
        if (!run?.gate_open) return;
        yield* advanceInvocations(
          store,
          t3,
          run,
          yield* snapshot,
          settlement.readForSettlement,
          freshSnapshot,
        );
        yield* dispatchIntents(run, snapshot, attempted);
        if ((yield* row(id))?.generation === run.generation) return;
      }
    });
  }
  /** Forwards every arrival whose deadline passed, before the pass dispatches its Handoffs. */
  function forwardDueWaits(runId: string) {
    return Effect.gen(function* () {
      for (const arrival of yield* store.dueWaitArrivals(runId))
        yield* store.forwardWaitArrival(runId, arrival.id, "timer");
    });
  }
  function dispatchIntents(runRow: RunRow, snapshot: SharedSnapshot, attempted: Set<string>) {
    return Effect.gen(function* () {
      for (const work of yield* store.dispatchable(runRow)) {
        if (closed) break;
        if (
          attempted.has(work.id) &&
          (work.state !== "pending" || work.problem === DELIVERY_AUTHORIZATION_REQUIRED)
        )
          continue;
        attempted.add(work.id);
        yield* dispatchIntent(runRow, work, yield* snapshot);
      }
    });
  }
  const preparing = ({ workspace }: RunRow) =>
    workspace.mode === "worktree" && workspace.state === "preparing";
  let progressCheckedAt: number | undefined;
  const publishOverdueProgress = Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    if (progressCheckedAt !== undefined)
      for (const run of yield* store.progressOverdueSince(progressCheckedAt, at))
        changes.runChanged(run.id);
    progressCheckedAt = at;
  });
  const reconcileRuns = Effect.fn("Runner.reconcile")(function* (
    onlyRunId?: string,
  ): Effect.fn.Return<Result<void>, unknown> {
    if (closed) return failure("conflict", "AgentEasel is shutting down.");
    return yield* sweeps
      .withPermit(
        Effect.gen(function* () {
          if (closed) return failure("conflict", "AgentEasel is shutting down.");
          // A Settled Run is driven only while it still owes an operation, so its work continues.
          const ids = (yield* store.runsToReconcile()).filter(
            (run) => onlyRunId === undefined || run.id === onlyRunId,
          );
          const phase = (
            work: (runId: string, shared: SharedSnapshot) => Effect.Effect<void, unknown>,
          ) =>
            Effect.flatMap(newSharedSnapshot, (shared) =>
              Effect.forEach(ids, (run) => work(run.id, shared), {
                concurrency: "unbounded",
                discard: true,
              }),
            );
          // Restart observes every Run before dispatching any pending intent.
          yield* phase((runId, shared) => drive(runId, "observe", shared));
          yield* phase(settleFinishedBlockThreads);
          yield* phase((runId, shared) => drive(runId, "dispatch", shared));
          yield* phase(settleWhenDone);
          // A confirmed manual settlement holds its Run's gate closed until it settles.
          const settling = yield* store.runsWithSettlement(ids.map((run) => run.id));
          yield* Effect.forEach(settling, (run) => advanceSettlement(run.run_id), {
            concurrency: "unbounded",
          });
          // Title generations run beside their Runs, also Archived ones still owing cleanup.
          yield* titles.reconcileTitleGenerations();
          for (const run of yield* store.runsPendingWorkerTitleSync()) titleSync.queue(run.id);
          titleSync.resumeInterruptedGroupConfirmations();
          // Include dispatches queued by reports while the sweep observed its Runs' workers.
          yield* drives.drain(ids.map((run) => run.id));
          yield* publishOverdueProgress;
          return { ok: true as const, value: undefined };
        }),
      )
      .pipe(Effect.uninterruptible);
  });
  const close = () =>
    closing
      .withPermit(
        Effect.gen(function* () {
          if (closed) return;
          closed = true;
          if (timer) yield* Fiber.interrupt(timer);
          yield* Fiber.interrupt(titleSync.worker);
          yield* waitTimers.close();
          yield* titleDeadlines.close();
          yield* starts.withPermit(Effect.void);
          yield* sweeps.withPermit(Effect.void);
          yield* Fiber.awaitAll(detached);
          yield* drives.drain();
          yield* store.drain();
        }),
      )
      .pipe(Effect.uninterruptible);
  yield* Effect.addFinalizer(close);
  return {
    ...actions,
    readFactoryTool: openBlockTools(store, getRun, images),
    ...openRunNavigation(store, snapshots),
    listRunNavigation: store.listRunNavigation,
    searchArchivedRuns: store.searchArchivedRuns,
    listRunListExtras: store.listRunListExtras,
    snoozeRun: store.snoozeRun,
    restoreRun: store.restoreRun,
    markRunWokeSeen: store.markRunWokeSeen,
    getRun,
    getRunBlockLocation: (runId: string, blockId: string) =>
      Effect.map(store.readBlock(runId, blockId), (block) => ({
        ok: true as const,
        value: block ? { blockId: block.block_id, invocationId: block.invocation_id } : null,
      })),
    getSubflowInvocation: store.getSubflowInvocation,
    listSubflowInvocations: (runId: string, blockId: string, limit: string, cursor: string) =>
      store.listSubflowInvocations(runId, blockId, queryPageLimit(limit), cursor || undefined),
    retrySubflowStop: (runId: string, invocationId: string) =>
      Effect.gen(function* () {
        const snapshot = yield* freshSnapshot();
        const run = yield* row(runId);
        if (!run) return failure("not_found", "This Run does not exist.");
        if (closed || !runConnected(run, snapshot))
          return failure(
            "conflict",
            "The Runner or this Run’s T3 Code environment is unavailable.",
          );
        const attempted = yield* store.retryInvocation(runId, invocationId);
        if (!attempted.ok) return attempted;
        yield* fork(drive(runId, "dispatch"));
        return yield* getRun(runId);
      }),
    listConditionArrivals: (runId: string, blockId: string, limit: string, cursor: string) =>
      store.listConditionArrivals(runId, blockId, queryPageLimit(limit), cursor || undefined),
    getRunJoin: (runId: string, blockId: string) => store.getRunJoin(runId, blockId),
    listAttention,
    getRunCreationPolicy: () =>
      Effect.succeed({ ok: true as const, value: { ready: true as const } }),
    startRun: (input: unknown) => starts.withPermit(start(input)).pipe(Effect.uninterruptible),
    startTextRun: (input: unknown, authorization?: StartAuthorization) =>
      starts.withPermit(startText(input, authorization)).pipe(Effect.uninterruptible),
    startBlockers,
    startPreflight,
    /** The Run a Start request ID was accepted as; undefined when it was never accepted. */
    acceptedStart: (requestId: string) =>
      Effect.gen(function* () {
        const accepted = yield* store.acceptedStart(requestId);
        return accepted ? yield* getRun(accepted.id) : undefined;
      }),
    /** The Run whose Human occurrence an attributed answer request answered; undefined when it
     * never applied. Another caller's answer to the same occurrence is not this request's. */
    acceptedHumanAnswer: (requestId: string) =>
      Effect.gen(function* () {
        const answered = yield* store.answeredByRequest(requestId);
        return answered ? yield* getRun(answered.run_id) : undefined;
      }),
    /** The Run an attributed Archive request archived; undefined when it never applied. A Run
     * archived by anyone else is not this request's. */
    acceptedArchive: (requestId: string) =>
      Effect.gen(function* () {
        const archived = yield* store.archivedByRequest(requestId);
        return archived ? yield* getRun(archived.id) : undefined;
      }),
    listRuns: (projectId: string) =>
      Effect.gen(function* () {
        const list = yield* actions.listTasks(projectId);
        if (!list.ok) return list;
        return {
          ok: true as const,
          value: list.value.flatMap((task) =>
            task.runs.map((run) => ({
              id: run.id,
              task: { id: task.id, title: task.title, projectId: task.projectId },
              flowId: run.flowId,
              flowName: run.flowName,
              startedAt: run.startedAt,
              lifecycle: run.lifecycle,
            })),
          ),
        };
      }),
    awaitWorkerTitles: () => titleSync.idle.await,
    reconcileRuns,
    initialize: () =>
      Effect.gen(function* () {
        yield* store.takeOwnership();
        yield* reconcileRuns();
        yield* Effect.forEach(yield* store.pendingWaits(), waitTimers.schedule, { discard: true });
        yield* Effect.forEach(yield* store.pendingContentFilterRecoveries(), waitTimers.schedule, {
          discard: true,
        });
        yield* Effect.forEach(yield* titles.pendingTitleDeadlines(), titleDeadlines.schedule, {
          discard: true,
        });
        timer = yield* Effect.forkIn(
          Effect.forever(
            Effect.gen(function* () {
              yield* Effect.sleep(intervalMs);
              yield* recoverOperation(reconcileRuns(), () => Effect.void);
            }),
          ),
          scope,
        );
      }),
    close,
  };
});
