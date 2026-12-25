import {
  CONTENT_FILTER_PROBLEM_MESSAGE,
  type RunAttention,
  type RunPullRequest,
} from "@agent-easel/contracts";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import type * as SqlClient from "effect/sql/SqlClient";
import { blockState, cancelledBeforeStart, decidingRun, failedRun } from "../observation-rules.ts";
import type { BlockRow, RunRow } from "../runner-types.ts";
import { now } from "../../time.ts";
import { failureRecoveryState, type WorkerThread } from "../worker-thread.ts";
import { recordActivationPhase } from "./activations.ts";
import { observeAttention, settlePendingAttention } from "./attention.ts";
import {
  cancelPendingRecovery,
  evaluateContentFilterFailure,
  type ScheduledContentFilterRecovery,
} from "./content-filter-recovery.ts";
import { currentReports, type CurrentReport } from "./current-report.ts";
import { followIdleWorker } from "./idle-worker.ts";
import { refreshWorkerLink } from "./deliveries.ts";
import { guardsHold } from "./guards.ts";
import { rowsChangedBy, type RunnerDatabase } from "./database.ts";
import { advanceGeneration, appendTimelineEvent } from "./steps.ts";
import { writeBlockState } from "./blocks.ts";

const comparePullRequests = (a: RunPullRequest, b: RunPullRequest) =>
  a.host.localeCompare(b.host) || a.repository.localeCompare(b.repository) || a.number - b.number;

function recordWorkerRepository(
  sql: SqlClient.SqlClient,
  bindingId: string,
  repository: WorkerThread["thread"]["repository"],
  time: string,
) {
  return Effect.gen(function* () {
    if (!repository) return;
    const [prior] = yield* sql<{
      branch: string | null;
    }>`SELECT branch FROM worker_repositories WHERE binding_id=${bindingId}`;
    const previous =
      yield* sql<RunPullRequest>`SELECT host,repository,number,url,state FROM worker_pull_requests WHERE binding_id=${bindingId} ORDER BY host,repository,number`;
    const current = [
      ...new Map(
        repository.pullRequests.map((pr) => [`${pr.host}/${pr.repository}/${pr.number}`, pr]),
      ).values(),
    ].sort(comparePullRequests);
    // Unchanged reads must not create navigation changes or replace the Run header.
    if (
      prior?.branch === repository.branch &&
      Equal.equals([...previous].sort(comparePullRequests), current)
    )
      return;
    yield* sql`INSERT INTO worker_repositories(binding_id,branch,updated_at) VALUES(${bindingId},${repository.branch},${time}) ON CONFLICT(binding_id) DO UPDATE SET branch=excluded.branch,updated_at=excluded.updated_at`;
    yield* sql`DELETE FROM worker_pull_requests WHERE binding_id=${bindingId}`;
    for (const pr of current)
      yield* sql`INSERT INTO worker_pull_requests(binding_id,host,repository,number,url,state) VALUES(${bindingId},${pr.host},${pr.repository},${pr.number},${pr.url},${pr.state}) ON CONFLICT(binding_id,host,repository,number) DO UPDATE SET url=excluded.url,state=excluded.state`;
  });
}

/** One T3 run of a worker thread as a fresh read showed it. */
type ExecutionRead = WorkerThread["thread"]["recentRuns"][number];

/**
 * Records `execution` of `scope`'s worker thread: its engine status, ordinal and native request
 * count, with `execution-observed` when its status changed. A new record belongs to `scope`'s
 * Block. `problem` replaces the recorded Problem; `"keep"` leaves an existing one and gives a new
 * record none.
 */
export function recordExecution(
  sql: SqlClient.SqlClient,
  scope: {
    readonly runId: string;
    readonly blockId: string;
    readonly threadId: string;
    readonly bindingId: string;
  },
  execution: ExecutionRead,
  nativeRequestCount: number,
  problem: "execution-failed" | null | "keep",
  threadIsIdle: boolean,
  time: string,
) {
  return Effect.gen(function* () {
    const { runId, blockId, threadId, bindingId } = scope;
    const [previous] = yield* sql<{
      engine_status: string;
    }>`SELECT engine_status FROM run_executions WHERE run_id=${runId} AND thread_id=${threadId} AND execution_id=${execution.runId}`;
    const keep = problem === "keep" ? 1 : 0;
    const recorded = problem === "keep" ? null : problem;
    const idle = threadIsIdle ? 1 : 0;
    yield* sql`INSERT INTO run_executions(run_id,block_id,thread_id,execution_id,binding_id,engine_status,ordinal,observed_at,problem,native_request_count) VALUES(${runId},${blockId},${threadId},${execution.runId},${bindingId},${execution.status},${execution.ordinal ?? null},${time},${recorded},${nativeRequestCount}) ON CONFLICT(run_id,thread_id,execution_id) DO UPDATE SET engine_status=excluded.engine_status,ordinal=COALESCE(excluded.ordinal,run_executions.ordinal),observed_at=excluded.observed_at,problem=CASE WHEN ${keep}=1 THEN run_executions.problem ELSE excluded.problem END,native_request_count=excluded.native_request_count,idle_since=CASE WHEN ${idle}=1 THEN run_executions.idle_since END
      WHERE run_executions.engine_status IS NOT excluded.engine_status OR run_executions.ordinal IS NOT COALESCE(excluded.ordinal,run_executions.ordinal)
        OR run_executions.native_request_count IS NOT excluded.native_request_count OR (${keep}=0 AND run_executions.problem IS NOT excluded.problem)
        OR (${idle}=0 AND run_executions.idle_since IS NOT NULL)`;
    if (previous?.engine_status !== execution.status)
      yield* appendTimelineEvent(sql, {
        kind: "execution-observed",
        runId,
        blockId,
        executionId: execution.runId,
        bindingId,
        engineStatus: execution.status,
        observedAt: time,
      });
  });
}

export function recordExecutionTimes(
  sql: SqlClient.SqlClient,
  scope: { readonly runId: string; readonly threadId: string },
  executions: readonly ExecutionRead[],
  time: string,
) {
  if (!executions.length) return Effect.void;
  return sql`UPDATE run_executions SET observed_at=${time} WHERE run_id=${scope.runId} AND thread_id=${scope.threadId}
    AND execution_id IN (SELECT value FROM json_each(${JSON.stringify(executions.map((execution) => execution.runId))}))`;
}

/** The Problem recorded on `execution`: a failed run is an execution failure, unless it did no work
 * after the Block's finished report (`noWork`). A run cancelled before it started keeps the
 * classification recorded when it was first seen cancelled once it no longer decides. */
function executionProblem(
  execution: ExecutionRead,
  deciding: ExecutionRead | null,
  noWork: boolean,
  recordedCancelled: boolean,
  isLatest: boolean,
): "execution-failed" | null | "keep" {
  if (!failedRun(execution.status)) return isLatest ? "keep" : null;
  if (execution.runId === deciding?.runId) return "execution-failed";
  if (cancelledBeforeStart(execution) && recordedCancelled) return "keep";
  return noWork ? null : "execution-failed";
}

type FinishedReportEvidence = {
  readonly reporting_execution_id: string | null;
  readonly accepted_at: string;
};

type Activations = Effect.Success<ReturnType<typeof currentReports>>;

function currentFinishedReports(
  sql: SqlClient.SqlClient,
  activations: Activations,
  blockIds: ReadonlySet<string>,
) {
  return Effect.gen(function* () {
    const reports = new Map<string, FinishedReportEvidence>();
    for (const activation of activations) {
      if (!blockIds.has(activation.blockId) || activation.report?.status !== "finished") continue;
      const [report] =
        yield* sql<FinishedReportEvidence>`SELECT reporting_execution_id,accepted_at FROM runtime_reports WHERE activation_id=${activation.activationId} AND status='finished' ORDER BY rowid DESC LIMIT 1`;
      if (report) reports.set(activation.blockId, report);
    }
    return reports;
  });
}

function buildNoWorkPredicate(
  recorded: readonly RecordedExecution[],
  recentRuns: readonly ExecutionRead[],
  reportsByOwner: ReadonlyMap<string, FinishedReportEvidence>,
  ownerOf: (execution: ExecutionRead) => string,
) {
  const byId = new Map(recorded.map((entry) => [entry.execution_id, entry]));
  const recentOrdinals = new Map(recentRuns.map((run) => [run.runId, run.ordinal]));
  const evidenceByOwner = new Map(
    [...reportsByOwner.entries()].map(([ownerId, report]) => {
      const reportingOrdinal = report.reporting_execution_id
        ? (recentOrdinals.get(report.reporting_execution_id) ??
          byId.get(report.reporting_execution_id)?.ordinal ??
          null)
        : null;
      const seenAfterReport = Math.max(
        -1,
        ...recorded
          .filter((entry) => entry.observed_at >= report.accepted_at)
          .map((entry) => recentOrdinals.get(entry.execution_id) ?? entry.ordinal ?? -1),
      );
      return [
        ownerId,
        { acceptedAt: report.accepted_at, reportingOrdinal, seenAfterReport },
      ] as const;
    }),
  );

  return (execution: ExecutionRead): boolean => {
    if (!cancelledBeforeStart(execution)) return false;
    const evidence = evidenceByOwner.get(ownerOf(execution));
    if (!evidence) return false;
    const prior = byId.get(execution.runId);
    if (prior?.engine_status === "cancelled") return prior.problem === null;
    if (prior && prior.observed_at >= evidence.acceptedAt) return true;
    const ordinal = execution.ordinal;
    if (ordinal === undefined) return false;
    return (
      (evidence.reportingOrdinal !== null && ordinal > evidence.reportingOrdinal) ||
      (evidence.seenAfterReport >= 0 && ordinal > evidence.seenAfterReport)
    );
  };
}

function recordExecutions(
  sql: SqlClient.SqlClient,
  run: RunRow,
  bindingId: string,
  { thread, finished, latest }: WorkerThread,
  ownerOf: (execution: ExecutionRead) => string,
  deciding: ExecutionRead | null,
  noWork: (execution: ExecutionRead) => boolean,
  recordedCancelled: (runId: string) => boolean,
  time: string,
) {
  return Effect.gen(function* () {
    for (const execution of thread.recentRuns)
      yield* recordExecution(
        sql,
        {
          runId: run.id,
          blockId: ownerOf(execution),
          threadId: thread.threadId,
          bindingId,
        },
        execution,
        thread.pendingRequestCount,
        executionProblem(
          execution,
          deciding,
          noWork(execution),
          recordedCancelled(execution.runId),
          execution.runId === latest?.runId,
        ),
        finished,
        time,
      );
  });
}

function workerObservation(worker: WorkerThread, ownsLatest: boolean) {
  return {
    worker_finished: ownsLatest && worker.finished ? 1 : 0,
    freshness: "fresh",
    pending_request_count: worker.thread.pendingRequestCount,
  } as const;
}

function activationBlockState(
  ownedByOther: boolean,
  problem: RunAttention["kind"] | null,
  worker: WorkerThread,
  current: "finished" | "working" | undefined,
) {
  if (!ownedByOther) return blockState(problem, worker, current);
  if (problem) return "error";
  return current === "finished" ? "finished" : "working";
}

function activationExecutionFields(
  ownedByOther: boolean,
  block: BlockRow,
  latest: ExecutionRead | null,
  ownExecutionStatus: string | null,
) {
  if (!ownedByOther)
    return {
      execution_id: latest?.runId ?? block.execution_id,
      engine_status: latest?.status ?? null,
    };
  return ownExecutionStatus !== null ? { engine_status: ownExecutionStatus } : {};
}

function recordIdleWorkerAttention(
  sql: SqlClient.SqlClient,
  run: RunRow,
  block: { readonly block_id: string },
  worker: WorkerThread,
  latest: ExecutionRead,
  report: CurrentReport | null,
  time: string,
) {
  return Effect.gen(function* () {
    const { block_id: blockId } = block;
    const missing =
      (yield* followIdleWorker(sql, run, blockId, worker, latest, report, time)) ===
      "missing-report";
    yield* observeAttention(
      sql,
      run.id,
      { block_id: blockId },
      latest.runId,
      "missing-report",
      missing,
      time,
    );
    return missing;
  });
}

function recordLatestProblem(
  sql: SqlClient.SqlClient,
  run: RunRow,
  { thread, latest }: WorkerThread,
  missingReport: boolean,
) {
  if (!latest || failedRun(latest.status)) return Effect.void;
  const problem = missingReport ? "missing-report" : null;
  return sql`UPDATE run_executions SET problem=${problem} WHERE run_id=${run.id} AND thread_id=${thread.threadId} AND execution_id=${latest.runId} AND problem IS NOT ${problem}`;
}

function recordActivation(
  sql: SqlClient.SqlClient,
  run: RunRow,
  block: BlockRow,
  worker: WorkerThread,
  activation: Activations[number] | undefined,
  latestOwner: string,
  ownExecutionStatus: string | null,
  time: string,
) {
  return Effect.gen(function* () {
    const { latest } = worker;
    const ownedByOther = latest !== null && latestOwner !== block.block_id;
    if (!activation) throw Error("Activation is missing.");
    const current = activation.report?.status;
    const missing =
      latest && !ownedByOther
        ? yield* recordIdleWorkerAttention(sql, run, block, worker, latest, activation.report, time)
        : false;
    const [pending] = yield* sql<{
      kind: RunAttention["kind"];
    }>`SELECT kind FROM run_attention WHERE run_id=${run.id} AND block_id=${block.block_id} AND kind IN ('execution-failed','missing-report') AND settled_at IS NULL ORDER BY kind LIMIT 1`;
    const problem = pending?.kind ?? null;
    const phase = current === "finished" ? "reported" : "assessing";
    yield* recordActivationPhase(sql, activation.activationId, phase, problem);
    yield* writeBlockState(
      sql,
      { runId: run.id, blockId: block.block_id },
      activationBlockState(ownedByOther, problem, worker, current),
      {
        ...activationExecutionFields(ownedByOther, block, latest, ownExecutionStatus),
        ...workerObservation(worker, latest !== null),
        problem,
      },
    );
    return missing;
  });
}

type RecordedExecution = {
  readonly execution_id: string;
  readonly block_id: string;
  readonly activation_id: string | null;
  readonly engine_status: string;
  readonly ordinal: number | null;
  readonly observed_at: string;
  readonly problem: string | null;
};

type SentContinuation = {
  readonly block_id: string;
  readonly activation_id: string;
};

function executionOwnerResolver(
  defaultBlockId: string,
  recorded: readonly RecordedExecution[],
  recentRuns: readonly ExecutionRead[],
  sentContinuations: readonly SentContinuation[],
) {
  const byId = new Map(recorded.map((entry) => [entry.execution_id, entry]));
  const recentOrdinals = new Map(recentRuns.map((run) => [run.runId, run.ordinal]));
  const activePrompts = sentContinuations
    .map((visit) => {
      const ordinals = recorded
        .filter(
          (entry) =>
            entry.activation_id === visit.activation_id || entry.block_id === visit.block_id,
        )
        .map((entry) => recentOrdinals.get(entry.execution_id) ?? entry.ordinal)
        .filter((ordinal): ordinal is number => ordinal !== null && ordinal !== undefined);
      return ordinals.length > 0
        ? { blockId: visit.block_id, promptOrdinal: Math.min(...ordinals) }
        : null;
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  return (execution: Pick<ExecutionRead, "runId" | "ordinal">): string => {
    const existing = byId.get(execution.runId);
    if (existing) return existing.block_id;
    const ordinal = execution.ordinal ?? recentOrdinals.get(execution.runId);
    if (ordinal === undefined) return defaultBlockId;
    let owner = defaultBlockId;
    let bestPromptOrdinal = -1;
    for (const prompt of activePrompts) {
      if (ordinal > prompt.promptOrdinal && prompt.promptOrdinal > bestPromptOrdinal) {
        bestPromptOrdinal = prompt.promptOrdinal;
        owner = prompt.blockId;
      }
    }
    return owner;
  };
}

const reportOfVisit = (activations: Activations, visit: SentContinuation) =>
  activations.find((entry) => entry.activationId === visit.activation_id)?.report ?? null;

function recordContinuations(
  sql: SqlClient.SqlClient,
  run: RunRow,
  visits: readonly SentContinuation[],
  worker: WorkerThread,
  activations: Activations,
  latestOwner: string,
  time: string,
) {
  return Effect.gen(function* () {
    const { latest } = worker;
    let missing = false;
    for (const visit of visits) {
      const report = reportOfVisit(activations, visit);
      const current = report?.status;
      const owned = latest && latestOwner === visit.block_id;
      if (
        owned &&
        (yield* recordIdleWorkerAttention(sql, run, visit, worker, latest, report, time))
      )
        missing = true;
      const [pending] = yield* sql<{
        kind: RunAttention["kind"];
      }>`SELECT kind FROM run_attention WHERE run_id=${run.id} AND block_id=${visit.block_id} AND kind IN ('execution-failed','missing-report') AND settled_at IS NULL ORDER BY kind LIMIT 1`;
      const problem = pending?.kind ?? null;
      yield* recordActivationPhase(
        sql,
        visit.activation_id,
        current === "finished" ? "reported" : "assessing",
        problem,
      );
      yield* writeBlockState(
        sql,
        { runId: run.id, blockId: visit.block_id },
        problem ? "error" : "sent",
        {
          ...(owned ? { execution_id: latest.runId, engine_status: latest.status } : {}),
          ...workerObservation(worker, Boolean(owned)),
          problem,
        },
      );
    }
    return missing;
  });
}

function recordWorkerFailure(
  sql: SqlClient.SqlClient,
  run: RunRow,
  ownerScope: { block_id: string },
  worker: WorkerThread,
  deciding: ExecutionRead,
  time: string,
) {
  return Effect.gen(function* () {
    const [filter] =
      deciding.status === "failed"
        ? yield* sql<{
            failure_settled_by_report: number;
          }>`SELECT failure_settled_by_report FROM run_executions
          WHERE run_id=${run.id} AND thread_id=${worker.thread.threadId} AND execution_id=${deciding.runId} AND failure_reason='content-filter'`
        : [];
    if (filter) {
      const decision = yield* evaluateContentFilterFailure(
        sql,
        run,
        ownerScope.block_id,
        worker.thread.threadId,
        deciding.runId,
        failureRecoveryState(worker, deciding.runId),
        time,
      );
      if (decision.action === "suppress") {
        yield* observeAttention(
          sql,
          run.id,
          ownerScope,
          deciding.runId,
          "execution-failed",
          false,
          time,
        );
        return decision.scheduled;
      }
      if (filter.failure_settled_by_report) return;
      if (decision.action === "exhausted") {
        yield* observeAttention(
          sql,
          run.id,
          ownerScope,
          deciding.runId,
          "execution-failed",
          true,
          time,
          CONTENT_FILTER_PROBLEM_MESSAGE,
        );
        return;
      }
    }
    yield* observeAttention(
      sql,
      run.id,
      ownerScope,
      deciding.runId,
      "execution-failed",
      true,
      time,
    );
    return undefined;
  });
}

function recordWorkerAttention(
  sql: SqlClient.SqlClient,
  run: RunRow,
  context: {
    runId: string;
    blockId: string;
    bindingId: string;
    ownsBlock: boolean;
    latestOwner: string;
    decidingOwner: string;
  },
  worker: WorkerThread,
  deciding: ExecutionRead | null,
  time: string,
): Effect.Effect<ScheduledContentFilterRecovery | undefined, unknown> {
  return Effect.gen(function* () {
    const ownerScope = { block_id: deciding ? context.decidingOwner : context.blockId };
    const ownsCurrentWork = context.ownsBlock || ownerScope.block_id !== context.blockId;
    if (ownsCurrentWork)
      yield* observeAttention(
        sql,
        context.runId,
        {
          bindingId: context.bindingId,
          block_id: context.ownsBlock ? context.blockId : context.latestOwner,
        },
        worker.latest?.runId ?? "",
        "native-request",
        worker.thread.pendingRequestCount > 0,
        time,
      );
    if (ownsCurrentWork && deciding && failedRun(deciding.status)) {
      return yield* recordWorkerFailure(sql, run, ownerScope, worker, deciding, time);
    }
    // A later run of the thread that completes recovers earlier execution failures.
    if (deciding?.status === "completed")
      yield* settlePendingAttention(
        sql,
        context.runId,
        ownerScope.block_id,
        "execution-failed",
        "completed",
        time,
      );
    return undefined;
  });
}

function cancelSupersededContentFilterRecoveries(
  sql: SqlClient.SqlClient,
  runId: string,
  worker: WorkerThread,
  reportsByOwner: ReadonlyMap<string, FinishedReportEvidence>,
  time: string,
) {
  return Effect.gen(function* () {
    const pending = yield* sql<{
      intent_id: string;
      block_id: string;
      source_execution_id: string;
      inactive_subflow: number;
    }>`SELECT r.intent_id,r.block_id,r.source_execution_id,
        EXISTS(SELECT 1 FROM run_blocks b JOIN subflow_invocations si ON si.id=b.invocation_id
          WHERE b.run_id=r.run_id AND b.block_id=r.block_id AND si.state<>'active') AS inactive_subflow
      FROM report_recoveries r JOIN operation_intents i ON i.id=r.intent_id
      WHERE r.run_id=${runId} AND r.thread_scope=${worker.thread.threadId}
        AND r.kind='content-filter' AND i.state='pending'`;
    if (!pending.length) return;
    for (const recovery of pending) {
      if (
        !recovery.inactive_subflow &&
        !reportsByOwner.has(recovery.block_id) &&
        failureRecoveryState(worker, recovery.source_execution_id) !== "superseded"
      )
        continue;
      const reason = reportsByOwner.has(recovery.block_id)
        ? "finished-report"
        : recovery.inactive_subflow
          ? "subflow-inactive"
          : "thread-activity";
      yield* cancelPendingRecovery(sql, runId, recovery.intent_id, recovery.block_id, reason, time);
    }
  });
}

function recordWorkerThread(
  sql: SqlClient.SqlClient,
  run: RunRow,
  block: BlockRow,
  worker: WorkerThread,
  time: string,
  failureReason?: "content-filter" | null,
) {
  return Effect.gen(function* () {
    const { thread, latest } = worker;
    const [binding] = yield* sql<{
      id: string;
    }>`SELECT id FROM run_thread_bindings WHERE run_id=${run.id} AND thread_id=${thread.threadId}`;
    if (!binding) throw Error("Worker binding is missing.");
    yield* recordWorkerRepository(sql, binding.id, thread.repository, time);
    yield* refreshWorkerLink(sql, binding.id, thread.link);
    const [ownedHere] =
      yield* sql`SELECT 1 FROM run_blocks b WHERE b.run_id=${run.id} AND b.block_id=${block.block_id}
      AND NOT EXISTS(SELECT 1 FROM subflow_invocations i WHERE i.id=b.invocation_id AND i.state<>'active')`;

    const recorded =
      yield* sql<RecordedExecution>`SELECT execution_id,block_id,activation_id,engine_status,ordinal,observed_at,problem FROM run_executions WHERE run_id=${run.id} AND thread_id=${thread.threadId}`;
    const sentContinuations =
      yield* sql<SentContinuation>`SELECT block_id,activation_id FROM continuation_visits WHERE run_id=${run.id} AND binding_id=${binding.id} AND kind='prompt' AND state='sent' ORDER BY rowid`;
    const recordOf = (runId: string) => recorded.find((entry) => entry.execution_id === runId);
    const ownerOf = executionOwnerResolver(
      block.block_id,
      recorded,
      thread.recentRuns,
      sentContinuations,
    );
    const ownerIds = new Set<string>([
      block.block_id,
      ...sentContinuations.map((visit) => visit.block_id),
      ...recorded.map((entry) => entry.block_id),
    ]);
    const activations = yield* currentReports(sql, run.id);
    const reportsByOwner = yield* currentFinishedReports(sql, activations, ownerIds);
    const noWork = buildNoWorkPredicate(recorded, thread.recentRuns, reportsByOwner, ownerOf);
    const deciding = decidingRun(worker, noWork);
    const latestOwner = latest ? ownerOf(latest) : block.block_id;
    yield* recordExecutions(
      sql,
      run,
      binding.id,
      worker,
      ownerOf,
      deciding,
      noWork,
      (runId) => recordOf(runId)?.engine_status === "cancelled",
      time,
    );
    if (latest && latest.status === "failed" && failureReason !== undefined) {
      const storedReason = failureReason === "content-filter" ? "content-filter" : "other";
      yield* sql`UPDATE run_executions SET failure_reason=${storedReason}
        WHERE run_id=${run.id} AND thread_id=${thread.threadId} AND execution_id=${latest.runId} AND failure_reason IS NULL`;
    }
    if (block.engine_status === "failed" || sentContinuations.length > 0)
      yield* cancelSupersededContentFilterRecoveries(sql, run.id, worker, reportsByOwner, time);
    const ownExecutionStatus = block.execution_id
      ? (thread.recentRuns.find((entry) => entry.runId === block.execution_id)?.status ??
        recordOf(block.execution_id)?.engine_status ??
        null)
      : null;
    const scheduled = yield* recordWorkerAttention(
      sql,
      run,
      {
        runId: run.id,
        blockId: block.block_id,
        bindingId: binding.id,
        ownsBlock: Boolean(ownedHere),
        latestOwner,
        decidingOwner: deciding ? ownerOf(deciding) : block.block_id,
      },
      worker,
      deciding,
      time,
    );
    const ownMissing =
      ownedHere &&
      (yield* recordActivation(
        sql,
        run,
        block,
        worker,
        activations.find((entry) => entry.blockId === block.block_id),
        latestOwner,
        ownExecutionStatus,
        time,
      ));
    const visitMissing = yield* recordContinuations(
      sql,
      run,
      sentContinuations,
      worker,
      activations,
      latestOwner,
      time,
    );
    yield* recordLatestProblem(sql, run, worker, ownMissing || visitMissing);
    return {
      scheduled,
      observedBlocks: [
        ...(ownedHere ? [block.block_id] : []),
        ...sentContinuations.map((visit) => visit.block_id),
      ],
    };
  });
}

const OBSERVATION_UNAVAILABLE = "Worker thread observation unavailable.";

export function openRunObservation(database: RunnerDatabase) {
  const ownerToken = database.owner.token;

  const recordWorkerObservation = (
    run: RunRow,
    block: BlockRow,
    worker: WorkerThread,
    failureReason?: "content-filter" | null,
  ) =>
    database.recordObservation(run.id, (sql) =>
      Effect.gen(function* () {
        if (!(yield* database.runHeldInEnvironment(sql, run)))
          return { value: undefined, moved: "nothing" as const };
        const unchanged = yield* guardsHold(sql, ownerToken, run.id, {
          generation: run.generation,
        });
        if (!unchanged) return { value: undefined, moved: "nothing" as const };
        const time = yield* now;
        const { value, changed } = yield* rowsChangedBy(
          sql,
          recordWorkerThread(sql, run, block, worker, time, failureReason),
        );
        yield* recordExecutionTimes(
          sql,
          { runId: run.id, threadId: worker.thread.threadId },
          worker.thread.recentRuns,
          time,
        );
        if (value.observedBlocks.length)
          yield* sql`UPDATE run_blocks SET observed_at=${time} WHERE run_id=${run.id} AND block_id IN ${sql.in(value.observedBlocks)}`;
        yield* advanceGeneration(sql, run.id);
        return { value: value.scheduled, moved: changed ? ("facts" as const) : ("times" as const) };
      }),
    );

  const markObservationUnavailable = (run: RunRow, blockId: string) =>
    database.recordObservation(run.id, (sql) =>
      Effect.gen(function* () {
        if (!(yield* database.runHeldInEnvironment(sql, run)))
          return { value: undefined, moved: "nothing" as const };
        const { changed } = yield* rowsChangedBy(
          sql,
          sql`UPDATE run_blocks SET freshness='stale',problem=${OBSERVATION_UNAVAILABLE} WHERE run_id=${run.id} AND block_id=${blockId}
            AND (freshness<>'stale' OR problem IS NOT ${OBSERVATION_UNAVAILABLE})
            AND NOT EXISTS(SELECT 1 FROM subflow_invocations i WHERE i.id=run_blocks.invocation_id AND i.state<>'active')`,
        );
        yield* advanceGeneration(sql, run.id);
        return { value: undefined, moved: changed ? ("facts" as const) : ("nothing" as const) };
      }),
    );

  return { recordWorkerObservation, markObservationUnavailable };
}
