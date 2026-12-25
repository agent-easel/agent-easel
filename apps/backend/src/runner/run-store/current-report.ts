import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { RuntimeReply } from "../../runtime-types.ts";
import { observeAttention, settlePendingAttention } from "./attention.ts";
import { cancelBlockContentFilterRecoveries } from "./content-filter-recovery.ts";
import type { ReportTarget } from "./records.ts";

export type CurrentReport = {
  readonly status: "working" | "finished";
  readonly acceptedAt: string;
  readonly fingerprint: string;
  readonly acknowledgement: RuntimeReply;
  readonly message: string | null;
  readonly executionId: string | null;
  readonly needsInput: boolean;
};

const latestInRun = (sql: SqlClient.SqlClient, runId: string) =>
  sql`a.run_id=${runId} AND a.rowid=(SELECT MAX(l.rowid) FROM run_activations l WHERE l.run_id=a.run_id AND l.block_id=a.block_id)`;

export function currentReports(sql: SqlClient.SqlClient, runId: string) {
  return Effect.map(
    sql<{
      run_id: string;
      block_id: string;
      activation_id: string;
      created_at: string;
      report: string | null;
    }>`SELECT a.run_id,a.block_id,a.id AS activation_id,a.created_at,COALESCE(
      (SELECT json_object('status','working','acceptedAt',accepted_at,'fingerprint',fingerprint,'acknowledgement',json(acknowledgement_json),'message',message,'executionId',execution_id,'needsInput',json(iif(needs_input,'true','false'))) FROM working_reports WHERE activation_id=a.id AND replaced_at IS NULL),
      (SELECT json_object('status','finished','acceptedAt',accepted_at,'fingerprint',fingerprint,'acknowledgement',json(acknowledgement_json),'message',result_message,'executionId',execution_id,'needsInput',json('false')) FROM runtime_reports WHERE activation_id=a.id AND status='finished' ORDER BY rowid DESC LIMIT 1)) AS report
      FROM run_activations a WHERE ${latestInRun(sql, runId)}`,
    (rows) =>
      rows.map((row) => ({
        runId: row.run_id,
        blockId: row.block_id,
        activationId: row.activation_id,
        createdAt: row.created_at,
        report: row.report === null ? null : (JSON.parse(row.report) as CurrentReport),
      })),
  );
}

const PROGRESS_OVERDUE_MS = 3 * 60 * 60 * 1000;

/** Progress starts with the current visit. Engine observations do not renew a worker report. */
export function currentProgress(sql: SqlClient.SqlClient, runId?: string) {
  return Effect.gen(function* () {
    const time = yield* Clock.currentTimeMillis;
    const rows = yield* sql<{
      run_id: string;
      block_id: string;
      created_at: string;
      message: string | null;
      accepted_at: string | null;
      finished: 0 | 1;
    }>`SELECT a.run_id,a.block_id,a.created_at,w.message,w.accepted_at,
      EXISTS(SELECT 1 FROM runtime_reports r WHERE r.activation_id=a.id AND r.status='finished') AS finished
      FROM run_activations a LEFT JOIN working_reports w ON w.activation_id=a.id AND w.replaced_at IS NULL
      WHERE ${
        runId === undefined
          ? sql`a.rowid IN (SELECT MAX(l.rowid) FROM run_activations l JOIN runs r ON r.id=l.run_id WHERE r.archived_at IS NULL GROUP BY l.run_id,l.block_id)`
          : latestInRun(sql, runId)
      }`;
    return rows.map((row) => ({
      runId: row.run_id,
      blockId: row.block_id,
      message: row.message,
      overdue:
        (row.accepted_at !== null || row.finished === 0) &&
        time - Date.parse(row.accepted_at ?? row.created_at) >= PROGRESS_OVERDUE_MS,
    }));
  });
}

export function progressOverdueSince(sql: SqlClient.SqlClient, since: number, at: number) {
  const limit = (time: number) => new Date(time - PROGRESS_OVERDUE_MS).toISOString();
  return sql<{
    id: string;
  }>`SELECT DISTINCT r.id FROM runs r JOIN run_activations a ON a.run_id=r.id
    LEFT JOIN working_reports w ON w.activation_id=a.id AND w.replaced_at IS NULL
    WHERE r.archived_at IS NULL AND r.settled_at IS NULL
      AND COALESCE(w.accepted_at,a.created_at)>${limit(since)} AND COALESCE(w.accepted_at,a.created_at)<=${limit(at)}`;
}

/** An identical repeat of the Block's current report returns that report's stored acknowledgement,
 * unless an execution failure or missing report is pending; then the repeat is a new report that
 * settles it. */
export function repeatedReport(
  sql: SqlClient.SqlClient,
  { runRow, block }: ReportTarget,
  fingerprint: string,
) {
  return Effect.gen(function* () {
    const current = (yield* currentReports(sql, runRow.id)).find(
      (entry) => entry.blockId === block.block_id,
    )?.report;
    if (current?.fingerprint !== fingerprint) return undefined;
    const needsInputInLaterTurn = current.needsInput && current.executionId !== block.execution_id;
    if (needsInputInLaterTurn) return undefined;
    const pending =
      yield* sql`SELECT id FROM run_attention WHERE run_id=${runRow.id} AND block_id=${block.block_id} AND settled_at IS NULL AND kind IN ('execution-failed','missing-report')`;
    return pending.length ? undefined : current.acknowledgement;
  });
}

/** What every accepted report ends before it is recorded: the activation's working report, the
 * Block's execution failures and its missing reports, keeping their history.
 * Record the accepted status on the work period for presentation and linked recovery. */
export function settleForReport(
  sql: SqlClient.SqlClient,
  { runRow, block, activationId }: ReportTarget,
  time: string,
  status: CurrentReport["status"],
) {
  return Effect.gen(function* () {
    yield* sql`UPDATE run_executions SET
      report_status=CASE WHEN execution_id=${block.execution_id} THEN ${status} ELSE report_status END,
      problem=CASE WHEN execution_id=${block.execution_id} AND problem='missing-report' THEN NULL ELSE problem END,
      failure_settled_by_report=CASE WHEN engine_status='failed' AND observed_at IS NOT NULL THEN 1 ELSE failure_settled_by_report END
      WHERE run_id=${runRow.id} AND block_id=${block.block_id} AND (execution_id=${block.execution_id}
        OR (engine_status='failed' AND observed_at IS NOT NULL AND failure_settled_by_report=0))`;
    yield* sql`UPDATE working_reports SET replaced_at=${time} WHERE activation_id=${activationId} AND replaced_at IS NULL`;
    yield* settlePendingAttention(
      sql,
      runRow.id,
      block.block_id,
      "execution-failed",
      "report-accepted",
      time,
    );
    if (status === "finished" && block.engine_status === "failed")
      yield* cancelBlockContentFilterRecoveries(
        sql,
        runRow.id,
        block.block_id,
        "finished-report",
        time,
      );
    yield* settleMissingReports(sql, runRow.id, block.block_id, time);
  });
}

function settleMissingReports(
  sql: SqlClient.SqlClient,
  runId: string,
  blockId: string,
  time: string,
) {
  return Effect.gen(function* () {
    const rows = yield* sql<{
      execution_id: string;
    }>`SELECT DISTINCT a.execution_id FROM run_attention a JOIN run_executions e ON e.run_id=a.run_id AND e.block_id=a.block_id AND e.execution_id=a.execution_id JOIN run_thread_bindings b ON b.id=e.binding_id WHERE a.run_id=${runId} AND a.block_id=${blockId} AND a.kind='missing-report' AND a.settled_at IS NULL AND b.role='worker'`;
    for (const row of rows)
      yield* observeAttention(
        sql,
        runId,
        { block_id: blockId },
        row.execution_id,
        "missing-report",
        false,
        time,
      );
  });
}
