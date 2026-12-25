import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { Fragment } from "effect/sql/Statement";
import type { RunRow } from "../runner-types.ts";
import type { WorkerThread } from "../worker-thread.ts";
import { now } from "../../time.ts";
import { currentReports } from "./current-report.ts";
import { guardsHold } from "./guards.ts";
import { recordExecution, recordExecutionTimes } from "./observation.ts";
import { clearSnooze } from "./presentation.ts";
import { settleReportRejections } from "./report-diagnostics.ts";
import type { RunnerDatabase } from "./database.ts";
import { advanceGeneration, appendTimelineEvent } from "./steps.ts";

export type SettlementReason = "automatic" | "manual" | "finish";

export function mutateUnsettled(
  database: RunnerDatabase,
  runId: string,
  guards: Parameters<typeof guardsHold>[3],
  body: (sql: SqlClient.SqlClient) => Effect.Effect<boolean, unknown>,
) {
  return database.mutate(runId, (sql) =>
    Effect.gen(function* () {
      if (!(yield* guardsHold(sql, database.owner.token, runId, guards))) return false;
      const [current] = yield* sql<{
        settled_at: string | null;
      }>`SELECT settled_at FROM runs WHERE id=${runId}`;
      if (current?.settled_at) return false;
      return yield* body(sql);
    }),
  );
}

export type SettledWorker = {
  readonly blockId: string;
  readonly threadId: string;
  readonly latest: WorkerThread["latest"];
  readonly latestRunId?: string | null;
  readonly executions: WorkerThread["thread"]["recentRuns"];
};

export function recordSettledExecutions(
  sql: SqlClient.SqlClient,
  runId: string,
  workers: readonly SettledWorker[],
  time: string,
) {
  return Effect.gen(function* () {
    for (const worker of workers) {
      const [binding] = yield* sql<{
        id: string;
      }>`SELECT id FROM run_thread_bindings WHERE run_id=${runId} AND thread_id=${worker.threadId}`;
      for (const execution of worker.executions) {
        const [owner] = yield* sql<{
          block_id: string;
          binding_id: string | null;
        }>`SELECT block_id,binding_id FROM run_executions WHERE run_id=${runId} AND thread_id=${worker.threadId} AND execution_id=${execution.runId}`;
        const bindingId = owner?.binding_id ?? binding?.id;
        if (bindingId)
          yield* recordExecution(
            sql,
            {
              runId,
              blockId: owner?.block_id ?? worker.blockId,
              threadId: worker.threadId,
              bindingId,
            },
            execution,
            0,
            "keep",
            false,
            time,
          );
      }
      yield* recordExecutionTimes(
        sql,
        { runId, threadId: worker.threadId },
        worker.executions,
        time,
      );
    }
  });
}

/** Settled leaves the main navigation and clears Snooze. */
export function markSettled(
  sql: SqlClient.SqlClient,
  runId: string,
  reason: SettlementReason,
  time: string,
) {
  return Effect.gen(function* () {
    yield* sql`UPDATE runs SET settled_at=${time} WHERE id=${runId}`;
    yield* clearSnooze(sql, runId);
    yield* appendTimelineEvent(sql, { kind: "run-settled", runId, reason, observedAt: time });
  });
}

/** Any accepted report from a Block of a Settled Run returns the Run to Active, advancing its
 * generation. */
export function returnToActive(
  sql: SqlClient.SqlClient,
  runId: string,
  blockId: string,
  reportId: string | undefined,
) {
  return Effect.gen(function* () {
    const changed =
      yield* sql`UPDATE runs SET settled_at=NULL WHERE id=${runId} AND settled_at IS NOT NULL RETURNING id`;
    if (!changed.length) return;
    yield* advanceGeneration(sql, runId);
    yield* appendTimelineEvent(sql, {
      kind: "run-activated",
      runId,
      blockId,
      ...(reportId === undefined ? {} : { reportId }),
      observedAt: yield* now,
    });
  });
}

/** The worker thread of a Block whose current result's T3 run has not been claimed yet. */
type ThreadSettlementCandidate = {
  readonly report_id: string;
  readonly thread_id: string;
  readonly execution_id: string;
};

/** An Agent Block owns its worker thread; a Continuation's prompt runs on the thread its visit is
 * bound to, so its result settles that thread for the prompt's T3 run. */
function finishedBlockCandidates(sql: SqlClient.SqlClient, runId: string) {
  return sql<ThreadSettlementCandidate>`SELECT c.report_id,c.thread_id,c.execution_id FROM (SELECT r.id AS report_id,COALESCE(b.thread_id,pt.thread_id) AS thread_id,r.execution_id,b.run_id,b.block_id,b.invocation_id,b.rowid AS block_order FROM run_blocks b JOIN run_activations a ON a.run_id=b.run_id AND a.block_id=b.block_id AND a.rowid=(SELECT MAX(l.rowid) FROM run_activations l WHERE l.run_id=b.run_id AND l.block_id=b.block_id) LEFT JOIN continuation_visits pv ON pv.activation_id=a.id LEFT JOIN run_thread_bindings pt ON pt.id=pv.binding_id LEFT JOIN working_reports w ON w.activation_id=a.id AND w.replaced_at IS NULL JOIN runtime_reports r ON r.activation_id=a.id AND r.status='finished' AND r.rowid=(SELECT MAX(n.rowid) FROM runtime_reports n WHERE n.activation_id=a.id AND n.status='finished') WHERE b.run_id=${runId} AND w.id IS NULL AND r.execution_id IS NOT NULL) c WHERE c.thread_id IS NOT NULL AND EXISTS(SELECT 1 FROM runs WHERE id=c.run_id AND block_settlement_enabled=1) AND NOT EXISTS(SELECT 1 FROM t3_thread_settlements s WHERE s.run_id=c.run_id AND s.thread_id=c.thread_id AND s.execution_id=c.execution_id) AND NOT EXISTS(WITH RECURSIVE stopped_tree(id) AS (SELECT sw.invocation_id FROM subflow_worker_stops sw JOIN subflow_invocations si ON si.id=sw.invocation_id WHERE si.run_id=c.run_id AND sw.thread_id=c.thread_id AND sw.execution_id IS NULL UNION ALL SELECT child.id FROM subflow_invocations child JOIN stopped_tree t ON child.parent_id=t.id) SELECT 1 FROM subflow_worker_stops sw JOIN subflow_invocations si ON si.id=sw.invocation_id WHERE si.run_id=c.run_id AND sw.thread_id=c.thread_id AND sw.execution_id=c.execution_id UNION ALL SELECT 1 FROM stopped_tree WHERE c.invocation_id IS NOT NULL AND id=c.invocation_id) AND NOT EXISTS(SELECT 1 FROM run_attention a2 WHERE a2.run_id=c.run_id AND a2.block_id=c.block_id AND a2.kind IN('execution-failed','missing-report') AND a2.settled_at IS NULL) AND NOT EXISTS(SELECT 1 FROM continuation_visits v JOIN run_thread_bindings t ON t.id=v.binding_id WHERE v.run_id=c.run_id AND t.thread_id=c.thread_id AND v.kind='prompt' AND v.state='sent')
    AND NOT EXISTS (
      SELECT 1 FROM run_thread_bindings t
      JOIN operation_intents i ON i.run_id=t.run_id AND i.binding_id=t.id
      JOIN runs r ON r.id=i.run_id
      JOIN run_blocks b ON b.run_id=i.run_id AND b.block_id=i.block_id
      LEFT JOIN subflow_invocations v ON v.id=b.invocation_id
      LEFT JOIN run_subflow_revisions s ON s.run_id=v.run_id AND s.flow_id=v.flow_id
      JOIN flow_revision_blocks target ON target.flow_revision_id=COALESCE(s.flow_revision_id,r.flow_revision_id)
        AND target.block_id=COALESCE(b.template_block_id,b.block_id) AND target.kind='human'
      WHERE t.run_id=c.run_id AND t.thread_id=c.thread_id AND i.kind='handoff'
        AND json_extract(i.target_json,'$.endingId') IS NULL
        AND (i.state='pending' OR EXISTS (
          SELECT 1 FROM human_occurrences h WHERE h.incoming_intent_id=i.id AND h.state='pending'
        ))
    ) ORDER BY c.block_order`;
}

/** Work that must finish locally before automatic settlement can advance. */
export function pendingRunWork(sql: SqlClient.SqlClient, runId: Fragment) {
  return sql`SELECT id FROM operation_intents WHERE run_id=${runId} AND state!='acknowledged' AND NOT (state='cancelled' AND (kind IN ('handoff','prepare') OR (kind='send' AND EXISTS(SELECT 1 FROM report_recoveries rr WHERE rr.intent_id=operation_intents.id)))) UNION ALL SELECT id FROM human_occurrences WHERE run_id=${runId} AND state='pending' UNION ALL SELECT id FROM wait_arrivals WHERE run_id=${runId} AND state='pending' UNION ALL SELECT ordinal FROM join_arrivals WHERE run_id=${runId} AND round_id IS NULL AND cancelled_at IS NULL UNION ALL SELECT run_id FROM run_workspaces WHERE run_id=${runId} AND state='preparing' UNION ALL SELECT id FROM continuation_visits WHERE run_id=${runId} AND state IN ('sent','queued') UNION ALL SELECT id FROM subflow_invocations WHERE run_id=${runId} AND state IN ('active','queued','stopping')`;
}

export function openRunSettlement(database: RunnerDatabase) {
  const ownerToken = database.owner.token;

  /** Every visited Block's current report is its finished result and no attention is pending:
   * the worker threads automatic settlement must find finished, or null. */
  function reportedBlockThreads(runId: string) {
    return database.transaction((sql) =>
      Effect.gen(function* () {
        const blocks = yield* sql<{
          block_id: string;
          thread_id: string;
        }>`SELECT block_id,thread_id FROM run_blocks WHERE run_id=${runId} AND thread_id IS NOT NULL ORDER BY rowid`;
        const closedWorkers = new Set(
          (yield* sql<{
            block_id: string;
          }>`SELECT b.block_id FROM run_blocks b JOIN subflow_invocations i ON i.id=b.invocation_id WHERE b.run_id=${runId} AND i.state IN ('returned','nothing-returned','cancelled')`).map(
            (block) => block.block_id,
          ),
        );
        const current = new Map(
          (yield* currentReports(sql, runId)).map((entry) => [entry.blockId, entry.report?.status]),
        );
        // A Continuation whose prompt is out owes its response, also once its worker's Block
        // reported.
        const pending =
          yield* sql`SELECT id FROM run_attention WHERE run_id=${runId} AND settled_at IS NULL UNION ALL SELECT id FROM continuation_visits WHERE run_id=${runId} AND state IN ('sent','queued')`;
        const done =
          blocks.length > 0 &&
          !pending.length &&
          blocks.every(
            (b) => closedWorkers.has(b.block_id) || current.get(b.block_id) === "finished",
          );
        return done ? blocks : null;
      }),
    );
  }

  function settleAutomatically(run: RunRow, workers: readonly SettledWorker[]) {
    const id = run.id;
    return mutateUnsettled(
      database,
      id,
      {
        owner: true,
        notArchived: true,
        liveEnvironment: true,
        gateOpen: true,
        generation: run.generation,
      },
      (sql) =>
        Effect.gen(function* () {
          // A replaced result's held handoffs are cancelled and owe no delivery, nor do idle-worker
          // preparations Runs made before Factory stopped preparing them. A rejected launch is
          // cancelled too, but its Block has no result. An unbound worktree still owes the launches
          // that join it, and a pending Wait arrival still owes its forwarding.
          const pending = yield* pendingRunWork(sql, sql`${id}`);
          if (pending.length) return false;
          const time = yield* now;
          yield* recordSettledExecutions(sql, id, workers, time);
          yield* markSettled(sql, id, "automatic", time);
          yield* sql`UPDATE runtime_reports SET completion_eligible_at=COALESCE(completion_eligible_at,${time}) WHERE run_id=${id}`;
          // Terminal activations have no handoff release to settle their recovery diagnostics.
          const reports = yield* sql<{
            block_id: string;
          }>`SELECT DISTINCT block_id FROM runtime_reports WHERE run_id=${id}`;
          for (const report of reports)
            yield* settleReportRejections(sql, id, report.block_id, time);
          return true;
        }),
    );
  }

  const threadSettlementCandidates = (runId: string) =>
    database.transaction((sql) => finishedBlockCandidates(sql, runId));

  function claimBlockThreadSettlement(run: RunRow, candidate: ThreadSettlementCandidate) {
    return database.mutate(run.id, (sql) =>
      Effect.gen(function* () {
        const held = yield* guardsHold(sql, ownerToken, run.id, {
          owner: true,
          notArchived: true,
          liveEnvironment: true,
          generation: run.generation,
        });
        if (!held) return false;
        const candidates = yield* finishedBlockCandidates(sql, run.id);
        if (!candidates.some((current) => current.report_id === candidate.report_id)) return false;
        const rows =
          yield* sql`INSERT INTO t3_thread_settlements(run_id,thread_id,execution_id,attempted_at) SELECT ${run.id},${candidate.thread_id},${candidate.execution_id},${yield* now} FROM runs WHERE id=${run.id} AND archived_at IS NULL ON CONFLICT DO NOTHING RETURNING thread_id`;
        return rows.length > 0;
      }),
    );
  }

  /** The bound worker threads of a Settled Run and the T3 run each was last bound at. */
  const settledRunThreads = (runId: string, latestByThread?: ReadonlyMap<string, string>) =>
    database.transaction((sql) =>
      Effect.gen(function* () {
        const rows = yield* sql<{
          thread_id: string;
          execution_id: string;
        }>`SELECT b.thread_id,(SELECT x.execution_id FROM run_executions x WHERE x.run_id=b.run_id AND x.thread_id=b.thread_id ORDER BY x.ordinal DESC,x.rowid DESC LIMIT 1) AS execution_id FROM run_blocks b WHERE b.run_id=${runId} AND b.thread_id IS NOT NULL AND EXISTS(SELECT 1 FROM run_executions x WHERE x.run_id=b.run_id AND x.thread_id=b.thread_id) ORDER BY b.rowid`;
        const resolved: { readonly thread_id: string; readonly execution_id: string }[] = [];
        for (const row of rows) {
          const preferred = latestByThread?.get(row.thread_id);
          const [recorded] = preferred
            ? yield* sql<{
                execution_id: string;
              }>`SELECT execution_id FROM run_executions WHERE run_id=${runId} AND thread_id=${row.thread_id} AND execution_id=${preferred}`
            : [];
          resolved.push({
            thread_id: row.thread_id,
            execution_id: recorded?.execution_id ?? row.execution_id,
          });
        }
        return resolved;
      }),
    );

  function claimSettledRunThreadSettlement(run: RunRow, threadId: string, executionId: string) {
    return database.mutate(run.id, (sql) =>
      Effect.gen(function* () {
        const held = yield* guardsHold(sql, ownerToken, run.id, {
          owner: true,
          notArchived: true,
          liveEnvironment: true,
        });
        if (!held) return false;
        const rows =
          yield* sql`INSERT INTO t3_thread_settlements(run_id,thread_id,execution_id,attempted_at) SELECT ${run.id},${threadId},${executionId},${yield* now} FROM runs WHERE id=${run.id} AND settled_at IS NOT NULL ON CONFLICT DO NOTHING RETURNING thread_id`;
        return rows.length > 0;
      }),
    );
  }

  const releaseThreadSettlement = (runId: string, threadId: string, executionId: string) =>
    database.mutate(
      runId,
      (sql) =>
        sql`DELETE FROM t3_thread_settlements WHERE run_id=${runId} AND thread_id=${threadId} AND execution_id=${executionId}`,
      () => false,
    );

  return {
    reportedBlockThreads,
    settleAutomatically,
    threadSettlementCandidates,
    claimBlockThreadSettlement,
    settledRunThreads,
    claimSettledRunThreadSettlement,
    releaseThreadSettlement,
  };
}
