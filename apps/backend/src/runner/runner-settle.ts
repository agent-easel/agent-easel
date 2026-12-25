import type { Result, RunSettlementOutcome, RunSettlementWorker } from "@agent-easel/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { T3Threads } from "../t3/threads.ts";
import { isT3AuthorizationRequired } from "../t3/connection.ts";
import { NO_T3_SUPPORT, type T3ContractSnapshot } from "../t3/contract.ts";
import type { ContractSnapshots } from "../connection.ts";
import { failure } from "../result.ts";
import { threadHref } from "../thread-link.ts";
import {
  stopDeferredForAuthorization,
  type BoundWorker,
  type RunStore,
  type SettledWorker,
  type SettlementWorkerRecord,
} from "./run-store/run-store.ts";
import { runConnected, runTarget, type RunnerLifecycle, type RunRow } from "./runner-types.ts";
import { recoverOperation, requestThreadStop } from "./runner-effects.ts";
import { fingerprint } from "../fingerprint.ts";
import { awaitingBackgroundWork, readWorkerThread, type WorkerThread } from "./worker-thread.ts";
import type { OwnedThreads } from "./owned-thread.ts";

/** How long a worker whose Stop T3 acknowledged may stay unfinished before it is unresolved. */
export const STOP_CONFIRMATION_MS = 30_000;

/** A fresh, correctly scoped read of a bound worker thread for manual settlement. */
export type SettlementRead =
  | {
      readonly finished: true;
      readonly latest: WorkerThread["latest"];
      readonly latestRunId: string | null;
      readonly recentRuns: WorkerThread["thread"]["recentRuns"];
    }
  | {
      readonly finished: false;
      readonly latest: WorkerThread["latest"];
      /** Whether confirmed settlement stops the thread: false when T3 could not show it in the
       * Run's scope, which Factory never stops, or when only queued work keeps it unfinished. */
      readonly stoppable: boolean;
      readonly problem: string;
      readonly authorizationRequired?: true;
    };

const UNREADABLE: SettlementRead = {
  finished: false,
  latest: null,
  stoppable: false,
  problem: "T3 Code could not show this worker thread in the Run's project and workspace.",
};
const AUTHORIZATION_REQUIRED: SettlementRead = {
  finished: false,
  latest: null,
  stoppable: false,
  problem: "T3 Code needs authorization again before AgentEasel can read this worker thread.",
  authorizationRequired: true,
};
const ENVIRONMENT_UNAVAILABLE: SettlementRead = {
  finished: false,
  latest: null,
  stoppable: false,
  problem: "The Run's T3 Code environment is unavailable.",
};
/** The snapshot of a pass with no worker thread to read, which asks T3 nothing. */
const UNREAD_SNAPSHOT: T3ContractSnapshot = {
  contextId: null,
  environment: null,
  answered: false,
  support: NO_T3_SUPPORT,
  lastReadyGrouping: null,
};

/** What still keeps an unfinished worker thread from counting as finished. */
function blocker(worker: WorkerThread) {
  const { thread } = worker;
  if (thread.activeRunId) return "T3 Code shows a run in progress.";
  if (thread.pendingRequestCount > 0) return "A native request is waiting in T3 Code.";
  if (awaitingBackgroundWork(thread))
    return "T3 Code shows this thread waiting on background work.";
  if (thread.recentRuns.some((run) => run.status === "queued"))
    return "T3 Code holds a queued run for this thread; remove it in T3 Code or let it run.";
  if (!worker.latest) return "T3 Code shows no run for this thread yet.";
  return "T3 Code has not confirmed that its delegated or background work settled.";
}

/** A worker's progress in the current attempt from its fresh read and its Stop record. */
function progress(read: SettlementRead, stop: SettlementWorkerRecord | undefined, time: number) {
  if (read.finished) return { state: "finished" as const, problem: null };
  if (stop?.stop_outcome === "acknowledged") {
    const waited = time - Date.parse(stop.stop_requested_at ?? "");
    return waited < STOP_CONFIRMATION_MS
      ? { state: "stopping" as const, problem: read.problem }
      : { state: "unresolved" as const, problem: `T3 Code acknowledged Stop, but ${read.problem}` };
  }
  if (stop?.stop_outcome) return { state: "unresolved" as const, problem: stop.stop_problem };
  if (stop && stopDeferredForAuthorization(stop))
    return {
      state: "unresolved" as const,
      problem:
        "T3 Code needs authorization again before AgentEasel can request Stop. AgentEasel requests it after reauthorization.",
    };
  if (stop?.stop_key)
    return {
      state: "unresolved" as const,
      problem: "AgentEasel restarted while requesting Stop, so its outcome is unknown.",
    };
  return { state: "unresolved" as const, problem: read.problem };
}

export function openRunnerSettle(
  store: RunStore,
  t3: T3Threads,
  lifecycle: RunnerLifecycle,
  freshSnapshot: ContractSnapshots["fresh"],
  ownedThreads: OwnedThreads,
) {
  function latestExecutions(workers: readonly SettledWorker[]) {
    return new Map(
      workers.flatMap((worker) => {
        const latestId = worker.latestRunId ?? worker.latest?.runId ?? null;
        return latestId ? ([[worker.threadId, latestId]] as const) : [];
      }),
    );
  }

  /** A worker thread T3 cannot read now keeps the Run Active until a later sweep. */
  function threadsFinished(
    run: RunRow,
    blocks: readonly { readonly block_id: string; readonly thread_id: string }[],
  ) {
    return recoverOperation(
      Effect.gen(function* () {
        const workers: SettledWorker[] = [];
        for (const block of blocks) {
          const worker = yield* Effect.tryPromise(() => readWorkerThread(t3, run, block.thread_id));
          if (!worker.finished) return null;
          workers.push({
            blockId: block.block_id,
            threadId: block.thread_id,
            latest: worker.latest,
            latestRunId: worker.latest?.runId ?? worker.thread.latestRunId ?? null,
            executions: worker.thread.recentRuns,
          });
        }
        return workers;
      }),
      () => Effect.succeed(null),
    );
  }

  /** Automatic settlement: every visited Block has its result, nothing is pending locally, no Human
   * occurrence is open and a fresh read finds every worker thread finished. */
  function settleWhenDone(id: string, shared: Effect.Effect<T3ContractSnapshot, unknown>) {
    return Effect.gen(function* () {
      const run = yield* store.readRun(id);
      if (!run || run.archived_at || run.settled_at || !run.gate_open) return;
      const blocks = yield* store.reportedBlockThreads(run.id);
      if (!blocks) return;
      const snapshot = yield* shared;
      const workers = runConnected(run, snapshot) ? yield* threadsFinished(run, blocks) : null;
      if (!workers) return;
      if (yield* store.settleAutomatically(run, workers))
        yield* settleWorkerThreads(run, Effect.succeed(snapshot), latestExecutions(workers));
    });
  }

  /** Settles worker threads whose Blocks already have a confirmed finished result while the Run continues. */
  function settleFinishedBlockThreads(
    id: string,
    shared: Effect.Effect<T3ContractSnapshot, unknown>,
  ) {
    return Effect.gen(function* () {
      const run = yield* store.readRun(id);
      if (!run || run.archived_at) return;
      const candidates = yield* store.threadSettlementCandidates(run.id);
      if (!candidates.length) return;
      const settle = ownedThreads.settler(runTarget(run), yield* shared);
      if (!settle) return;
      for (const candidate of candidates) {
        const ready = yield* recoverOperation(
          Effect.tryPromise(async () => {
            const worker = await readWorkerThread(t3, run, candidate.thread_id);
            return worker.finished && worker.latest?.runId === candidate.execution_id;
          }),
          () => Effect.succeed(false),
        );
        if (!ready) continue;
        yield* settle({
          threadId: candidate.thread_id,
          claim: store.claimBlockThreadSettlement(run, candidate),
          release: store.releaseThreadSettlement(
            run.id,
            candidate.thread_id,
            candidate.execution_id,
          ),
        });
      }
    });
  }

  /** Best-effort native organization of a Settled Run's worker threads. A possibly issued
   * settlement is never replayed for the same run of a thread, so a manual reopen in T3 is
   * preserved; Factory never unsettles. `snapshot` is taken only when there is a thread. */
  function settleWorkerThreads(
    run: RunRow,
    snapshot: Effect.Effect<T3ContractSnapshot, unknown>,
    latestByThread: ReadonlyMap<string, string>,
  ) {
    return Effect.gen(function* () {
      const threads = yield* store.settledRunThreads(run.id, latestByThread);
      if (!threads.length) return;
      const settle = ownedThreads.settler(runTarget(run), yield* snapshot);
      if (!settle) return;
      for (const thread of threads) {
        yield* settle({
          threadId: thread.thread_id,
          claim: store.claimSettledRunThreadSettlement(run, thread.thread_id, thread.execution_id),
          release: store.releaseThreadSettlement(run.id, thread.thread_id, thread.execution_id),
        });
      }
    });
  }

  /** The run Stop is judged by. T3 makes a queued run the thread's latest, and that run's wait
   * never settles while it waits, so a thread with no active run or native request whose latest
   * run is queued is judged, as T3's own Stop targets it, by its latest run that is not queued;
   * null when it has none. Otherwise the active or latest run. */
  function judgedRun({ thread, latest }: WorkerThread) {
    if (thread.activeRunId || thread.pendingRequestCount > 0 || latest?.status !== "queued")
      return latest;
    return thread.recentRuns
      .filter((entry) => entry.status !== "queued")
      .reduce<WorkerThread["latest"]>(
        (best, entry) => (!best || (entry.ordinal ?? 0) >= (best.ordinal ?? 0) ? entry : best),
        null,
      );
  }

  /** Factory's completion rule, plus no queued run, read in the Run's project and workspace. A
   * thread whose judged run and its delegated work settled is unfinished only by queued work,
   * which Stop would not end: it is not stopped. */
  function readForSettlement(run: RunRow, threadId: string) {
    return recoverOperation(
      Effect.tryPromise({
        try: async (): Promise<SettlementRead> => {
          const worker = await readWorkerThread(t3, run, threadId);
          const queued = worker.thread.recentRuns.some((entry) => entry.status === "queued");
          if (worker.finished && !queued)
            return {
              finished: true,
              latest: worker.latest,
              latestRunId: worker.latest?.runId ?? worker.thread.latestRunId ?? null,
              recentRuns: worker.thread.recentRuns,
            };
          const judged = judgedRun(worker);
          const stoppable =
            judged === worker.latest
              ? !worker.finished
              : !!judged &&
                (awaitingBackgroundWork(worker.thread) ||
                  (await t3.readDelegatedSettlement(runTarget(run), threadId, judged.runId))
                    .state !== "settled");
          return { finished: false, latest: judged, stoppable, problem: blocker(worker) };
        },
        catch: (error) => error,
      }),
      (error) =>
        Effect.succeed(isT3AuthorizationRequired(error) ? AUTHORIZATION_REQUIRED : UNREADABLE),
    );
  }

  /** The pass's T3 contract snapshot, taken only when the pass has worker threads to read. */
  function passSnapshot(workers: readonly BoundWorker[]) {
    return workers.length ? freshSnapshot() : Effect.succeed(UNREAD_SNAPSHOT);
  }

  function readWorkers(run: RunRow, workers: readonly BoundWorker[], snapshot: T3ContractSnapshot) {
    return Effect.gen(function* () {
      const live = runConnected(run, snapshot);
      const reads = new Map<string, SettlementRead>();
      for (const worker of workers)
        reads.set(
          worker.thread_id,
          live ? yield* readForSettlement(run, worker.thread_id) : ENVIRONMENT_UNAVAILABLE,
        );
      return reads;
    });
  }

  function requestStops(
    run: RunRow,
    attempt: number,
    workers: readonly BoundWorker[],
    reads: ReadonlyMap<string, SettlementRead>,
    snapshot: T3ContractSnapshot,
  ) {
    return Effect.gen(function* () {
      const support = snapshot.support.stop;
      for (const worker of workers) {
        if (!support.supported) {
          yield* store.recordStopOutcome(
            run,
            attempt,
            worker,
            "unsupported",
            `T3 Code cannot stop worker threads: ${support.explanation}`,
          );
          continue;
        }
        const recheck = yield* freshSnapshot();
        if (!recheck.contextId) continue;
        if (!runConnected(run, recheck)) {
          yield* store.recordStopOutcome(
            run,
            attempt,
            worker,
            "failed",
            "The Run's T3 Code environment changed before AgentEasel could request Stop.",
          );
          continue;
        }
        if (recheck.contextId !== snapshot.contextId) continue;
        const key = fingerprint(`${run.id}:settle:${attempt}:${worker.thread_id}`);
        const executionId = reads.get(worker.thread_id)?.latest?.runId ?? null;
        if (
          !(yield* store.claimWorkerStop(run, attempt, worker, {
            key,
            executionId,
            contextId: recheck.contextId,
          }))
        )
          continue;
        const outcome = yield* requestThreadStop(t3, runTarget(run), worker.thread_id, key);
        yield* store.recordStopOutcome(
          run,
          attempt,
          worker,
          outcome,
          outcome === "failed" ? "T3 Code did not accept the Stop request." : null,
        );
      }
    });
  }

  /** Stops `stops` and reads each again. */
  function stopAndReread(
    run: RunRow,
    attempt: number,
    stops: readonly BoundWorker[],
    reads: Map<string, SettlementRead>,
    snapshot: T3ContractSnapshot,
  ) {
    return Effect.gen(function* () {
      yield* requestStops(run, attempt, stops, reads, snapshot);
      for (const worker of stops)
        reads.set(worker.thread_id, yield* readForSettlement(run, worker.thread_id));
    });
  }

  /** Settles `run` once every bound worker read finished, cancelling its owed work, then
   * best-effort settles its worker threads in T3. */
  function complete(
    run: RunRow,
    workers: readonly BoundWorker[],
    reads: ReadonlyMap<string, SettlementRead>,
  ) {
    return Effect.gen(function* () {
      const settledWorkers = workers.map((worker) => {
        const read = reads.get(worker.thread_id)!;
        return {
          blockId: worker.block_id,
          threadId: worker.thread_id,
          latest: read.latest,
          latestRunId: read.finished ? read.latestRunId : null,
          executions: read.finished ? read.recentRuns : [],
        };
      });
      const settled = yield* store.completeSettlement(run, settledWorkers);
      if (settled) {
        const latestByThread = latestExecutions(settledWorkers);
        yield* lifecycle.fork(
          recoverOperation(
            Effect.flatMap(store.readRun(run.id), (row) =>
              row ? settleWorkerThreads(row, freshSnapshot(), latestByThread) : Effect.void,
            ),
            () => Effect.void,
          ),
        );
      }
      return settled;
    });
  }

  /**
   * One pass of a confirmed manual settlement, in the Run's drive lane. Its gate is already
   * closed. Every bound worker is read fresh; the backend that accepted the attempt stops each
   * stoppable worker once and reads it again. Workers not stoppable yet, such as unreadable
   * ones, keep their Stop eligibility for later passes; a worker bound later by a launch search joins the attempt.
   * Once a pass reads every worker finished and no launch outcome is unresolved, the Run settles; otherwise each
   * worker's progress is recorded, and a worker that cannot be stopped or confirmed stays
   * unresolved until the user retries.
   */
  function advanceSettlement(id: string) {
    return lifecycle.serial(id, () =>
      recoverOperation(
        Effect.gen(function* () {
          const run = yield* store.readRun(id);
          if (!run || run.archived_at || run.settled_at || run.gate_open) return;
          const operation = yield* store.readSettlementAttempt(id);
          if (!operation) return;
          const workers = yield* store.boundWorkers(id);
          const snapshot = yield* passSnapshot(workers);
          const reads = yield* readWorkers(run, workers, snapshot);
          const stoppable = workers.filter((worker) => {
            const read = reads.get(worker.thread_id)!;
            return !read.finished && read.stoppable;
          });
          const stops =
            stoppable.length && (yield* store.claimStopPass(run, operation.attempt))
              ? stoppable
              : stoppable.filter((worker) => {
                  const record = operation.workers.find(
                    (entry) => entry.thread_id === worker.thread_id,
                  );
                  const unclaimed =
                    !record || (record.stop_key === null && record.stop_outcome === null);
                  return (
                    (operation.owned && unclaimed) ||
                    (!!record && stopDeferredForAuthorization(record))
                  );
                });
          if (stops.length) yield* stopAndReread(run, operation.attempt, stops, reads, snapshot);
          const launchesResolved = !(yield* store.unresolvedLaunches(id)).length;
          if (
            launchesResolved &&
            workers.every((worker) => reads.get(worker.thread_id)!.finished) &&
            (yield* complete(run, workers, reads))
          )
            return;
          const records = (yield* store.readSettlementAttempt(id))?.workers ?? [];
          const time = yield* Clock.currentTimeMillis;
          yield* store.recordSettlementProgress(
            run,
            operation.attempt,
            workers.map((worker) => ({
              ...worker,
              ...progress(
                reads.get(worker.thread_id)!,
                records.find((record) => record.thread_id === worker.thread_id),
                time,
              ),
            })),
          );
        }),
        () => Effect.void,
      ),
    );
  }

  /** The answer for the Run as it now is, after a confirmed or repeated Settle. */
  function currentOutcome(id: string) {
    return Effect.gen(function* (): Effect.fn.Return<Result<RunSettlementOutcome>, unknown> {
      const detail = yield* lifecycle.getRun(id);
      if (!detail.ok) return detail;
      const run = detail.value;
      if (run.lifecycle === "settled") return { ok: true, value: { outcome: "settled", run } };
      if (run.settlement) return { ok: true, value: { outcome: run.settlement.state, run } };
      return failure("conflict", "The Run changed while AgentEasel settled it. Settle again.");
    });
  }

  function settleIfFinished(id: string) {
    return lifecycle.serial(id, () =>
      Effect.gen(function* (): Effect.fn.Return<Result<RunSettlementOutcome>, unknown> {
        const run = yield* store.readRun(id);
        if (!run) return failure("not_found", "This Run does not exist.");
        if (run.archived_at || run.settled_at || !run.gate_open) return yield* currentOutcome(id);
        const workers = yield* store.boundWorkers(id);
        const reads = yield* readWorkers(run, workers, yield* passSnapshot(workers));
        // After the reads, which recheck the connection: confirming could never settle this Run.
        const replaced = yield* store.differentEnvironment(id);
        if (replaced) return replaced;
        const launches = yield* store.unresolvedLaunches(id);
        if (!launches.length && workers.every((worker) => reads.get(worker.thread_id)!.finished)) {
          // A report or answer accepted during the reads makes `complete` refuse; the user retries.
          yield* complete(run, workers, reads);
          return yield* currentOutcome(id);
        }
        const detail = yield* lifecycle.getRun(id);
        if (!detail.ok) return detail;
        return {
          ok: true,
          value: {
            outcome: "confirmation-required",
            run: detail.value,
            workers: [
              ...workers.map((worker): RunSettlementWorker => {
                const read = reads.get(worker.thread_id)!;
                return {
                  blockId: worker.block_id,
                  blockName: worker.name,
                  threadId: worker.thread_id,
                  link: threadHref(worker.link),
                  // Only a worker confirming stops is executing; Factory never stops a thread it
                  // cannot read, or one that only queued work keeps unfinished.
                  state: read.finished ? "finished" : read.stoppable ? "executing" : "unresolved",
                  stopRequestedAt: null,
                  stopOutcome: null,
                  problem: read.finished ? null : read.problem,
                };
              }),
              ...launches,
            ],
          },
        };
      }),
    );
  }

  return {
    settleIfFinished,
    currentOutcome,
    advanceSettlement,
    readForSettlement,
    settleWhenDone,
    settleFinishedBlockThreads,
  };
}

/** The settlement steps the Runner drives and Settle's entry point runs. */
export type RunnerSettlement = ReturnType<typeof openRunnerSettle>;
