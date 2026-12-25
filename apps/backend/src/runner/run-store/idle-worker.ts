import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { owesDecision } from "../observation-rules.ts";
import type { RunRow } from "../runner-types.ts";
import type { WorkerThread } from "../worker-thread.ts";
import type { CurrentReport } from "./current-report.ts";
import { createReportRequest } from "./request-report.ts";

const IDLE_GRACE_MS = 10 * 60_000;
const MAX_UNDECIDED_REQUESTS = 2;

export function followIdleWorker(
  sql: SqlClient.SqlClient,
  run: RunRow,
  blockId: string,
  worker: WorkerThread,
  latest: { readonly runId: string },
  report: CurrentReport | null,
  time: string,
) {
  return Effect.gen(function* () {
    if (!owesDecision(worker, report)) return null;
    const threadId = worker.thread.threadId;
    const [execution] = yield* sql<{
      idle_since: string | null;
    }>`SELECT idle_since FROM run_executions
      WHERE run_id=${run.id} AND thread_id=${threadId} AND execution_id=${latest.runId}`;
    if (!execution) return null;
    const idleSince = execution.idle_since ?? time;
    if (execution.idle_since === null)
      yield* sql`UPDATE run_executions SET idle_since=${time}
        WHERE run_id=${run.id} AND thread_id=${threadId} AND execution_id=${latest.runId}`;
    const requests = yield* undecidedRequestsBefore(sql, run.id, latest.runId);
    const neverReported = report === null && requests === 0 ? "missing-report" : null;
    const idleMs = Date.parse(time) - Date.parse(idleSince);
    if (idleMs < IDLE_GRACE_MS) return neverReported;
    if (requests >= MAX_UNDECIDED_REQUESTS) {
      const alreadyRaised = yield* hasEarlierProblem(sql, run.id, blockId, latest.runId);
      return alreadyRaised ? null : "missing-report";
    }
    yield* requestDecisionOnce(sql, run, blockId, threadId, latest.runId, requests + 1, time);
    return neverReported;
  });
}

function undecidedRequestsBefore(sql: SqlClient.SqlClient, runId: string, executionId: string) {
  return Effect.map(
    sql<{
      attempt: number | null;
    }>`SELECT r.attempt FROM report_recoveries r JOIN operation_intents i ON i.id=r.intent_id
      WHERE r.run_id=${runId} AND r.kind='request-report' AND i.state='acknowledged' AND json_extract(i.result_json,'$.runId')=${executionId}`,
    (rows) => rows[0]?.attempt ?? 0,
  );
}

function hasEarlierProblem(
  sql: SqlClient.SqlClient,
  runId: string,
  blockId: string,
  executionId: string,
) {
  return Effect.map(
    sql`SELECT id FROM run_attention WHERE run_id=${runId} AND block_id=${blockId} AND kind='missing-report' AND settled_at IS NULL AND execution_id<>${executionId}`,
    (rows) => rows.length > 0,
  );
}

function requestDecisionOnce(
  sql: SqlClient.SqlClient,
  run: RunRow,
  blockId: string,
  threadId: string,
  executionId: string,
  attempt: number,
  time: string,
) {
  return Effect.gen(function* () {
    const [block] = yield* sql<{ public_id: string | null }>`SELECT b.public_id
      FROM run_blocks b JOIN runs u ON u.id=b.run_id
      WHERE u.id=${run.id} AND u.gate_open=1 AND u.archived_at IS NULL AND u.settled_at IS NULL
        AND b.block_id=${blockId} AND b.execution_id=${executionId}
        AND NOT EXISTS(SELECT 1 FROM subflow_invocations s WHERE s.id=b.invocation_id AND s.state<>'active')
        AND NOT EXISTS(SELECT 1 FROM report_recoveries r WHERE r.run_id=b.run_id AND r.block_id=b.block_id AND r.source_execution_id=b.execution_id)
        AND NOT EXISTS(SELECT 1 FROM operation_intents i WHERE i.run_id=b.run_id AND i.block_id=b.block_id AND i.kind IN ('send','launch') AND i.state IN ('pending','reserved','uncertain'))`;
    if (!block?.public_id) return;
    yield* createReportRequest(
      sql,
      run,
      {
        blockId,
        publicId: block.public_id,
        threadId,
        executionId,
        automatic: { attempt, maxAttempts: MAX_UNDECIDED_REQUESTS },
      },
      time,
    );
  });
}
