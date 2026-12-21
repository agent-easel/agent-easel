import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { newId } from "../../ids.ts";
import { now } from "../../time.ts";
import type { RunRow } from "../runner-types.ts";
import { runTarget } from "../runner-types.ts";
import { workerRevisitPayload } from "../worker-payloads.ts";
import { createDelivery } from "./deliveries.ts";
import type { RunnerDatabase } from "./database.ts";
import { advanceGeneration, appendTimelineEvent } from "./steps.ts";

const CONTENT_FILTER_RETRY_DELAYS_MS = [10_000, 60_000] as const;

const CONTENT_FILTER_CONTINUE_MESSAGE =
  "The provider's content filter interrupted your previous turn. Continue the current Block from where you stopped: check what is already done, and do not repeat completed side effects such as comments, pushes, or reports.";

export type ScheduledContentFilterRecovery = {
  readonly id: string;
  readonly runId: string;
  readonly deadlineAt: string;
};

export function cancelPendingContentFilterIntent(
  sql: SqlClient.SqlClient,
  runId: string,
  intentId: string,
  blockId: string,
  reason: string,
  time: string,
) {
  return Effect.gen(function* () {
    const cancelled = yield* sql<{ id: string }>`UPDATE operation_intents
      SET state='cancelled',payload_json=NULL,problem=${"cancelled:" + reason},reconciled_at=${time}
      WHERE id=${intentId} AND run_id=${runId} AND state='pending' RETURNING id`;
    if (!cancelled.length) return false;
    yield* sql`UPDATE report_recoveries SET cancelled_at=${time},cancel_reason=${reason}
      WHERE intent_id=${intentId} AND cancelled_at IS NULL`;
    yield* appendTimelineEvent(sql, {
      kind: "operation-cancelled",
      runId,
      blockId,
      intentId,
      observedAt: time,
    });
    return true;
  });
}

export function cancelBlockContentFilterRecoveries(
  sql: SqlClient.SqlClient,
  runId: string,
  blockId: string,
  reason: string,
  time: string,
) {
  return Effect.gen(function* () {
    const pending = yield* sql<{ intent_id: string }>`SELECT r.intent_id
      FROM report_recoveries r JOIN operation_intents i ON i.id=r.intent_id
      WHERE r.run_id=${runId} AND r.block_id=${blockId} AND r.kind='content-filter' AND i.state='pending'`;
    for (const row of pending)
      yield* cancelPendingContentFilterIntent(sql, runId, row.intent_id, blockId, reason, time);
  });
}

export type ContentFilterDecision =
  | { readonly action: "suppress"; readonly scheduled?: ScheduledContentFilterRecovery }
  | { readonly action: "raise-problem" | "exhausted" };

export function evaluateContentFilterFailure(
  sql: SqlClient.SqlClient,
  run: RunRow,
  blockId: string,
  threadId: string,
  executionId: string,
  state: "ready" | "wait" | "superseded",
  time: string,
): Effect.Effect<ContentFilterDecision, unknown> {
  return Effect.gen(function* () {
    const [reportedAfterFailure] = yield* sql`SELECT 1 FROM run_events report
      WHERE report.run_id=${run.id} AND report.block_id=${blockId} AND report.execution_id=${executionId}
        AND report.kind='report-accepted' AND report.sequence > (
          SELECT MAX(failure.sequence) FROM run_events failure
          JOIN run_thread_bindings binding ON binding.id=failure.binding_id
          WHERE failure.run_id=report.run_id AND failure.block_id=report.block_id
            AND failure.execution_id=report.execution_id AND binding.thread_id=${threadId}
            AND failure.kind='execution-observed' AND failure.engine_status='failed'
        ) LIMIT 1`;
    if (reportedAfterFailure) return { action: "suppress" };

    const [existing] = yield* sql<{
      intent_id: string;
      state: string;
      cancel_reason: string | null;
      not_before: string | null;
    }>`SELECT r.intent_id,i.state,r.not_before,r.cancel_reason
      FROM report_recoveries r JOIN operation_intents i ON i.id=r.intent_id
      WHERE r.run_id=${run.id} AND r.block_id=${blockId} AND r.thread_scope=${threadId} AND r.source_execution_id=${executionId} AND r.kind='content-filter'
      ORDER BY r.rowid DESC LIMIT 1`;
    if (existing) return existingDecision(run.id, existing);

    const [block] = yield* sql<{ public_id: string | null }>`SELECT b.public_id
      FROM run_blocks b JOIN runs u ON u.id=b.run_id
      WHERE u.gate_open=1 AND u.archived_at IS NULL AND u.settled_at IS NULL AND b.run_id=${run.id} AND b.block_id=${blockId}
        AND NOT EXISTS(SELECT 1 FROM subflow_invocations i WHERE i.id=b.invocation_id AND i.state<>'active')`;
    if (!block?.public_id) return { action: "raise-problem" };

    const [activation] = yield* sql<{ id: string }>`SELECT id FROM run_activations
      WHERE run_id=${run.id} AND block_id=${blockId} ORDER BY rowid DESC LIMIT 1`;
    if (!activation) return { action: "raise-problem" };

    const [finished] = yield* sql<{ id: string }>`SELECT id FROM runtime_reports
      WHERE activation_id=${activation.id} AND status='finished' LIMIT 1`;
    if (finished) return { action: "raise-problem" };

    const [used] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count
      FROM report_recoveries r JOIN operation_intents i ON i.id=r.intent_id
      WHERE r.run_id=${run.id} AND r.block_id=${blockId} AND r.activation_id=${activation.id}
        AND r.kind='content-filter' AND i.state<>'cancelled'`;
    const attemptIndex = used?.count ?? 0;
    if (attemptIndex >= CONTENT_FILTER_RETRY_DELAYS_MS.length) return { action: "exhausted" };

    if (state === "superseded") return { action: "raise-problem" };
    if (state === "wait") return { action: "suppress" };
    const [delivery] =
      yield* sql`SELECT id FROM operation_intents WHERE run_id=${run.id} AND block_id=${blockId} AND kind IN ('send','launch') AND state IN ('pending','reserved','uncertain') LIMIT 1`;
    if (delivery) return { action: "suppress" };
    const attempt = attemptIndex + 1;
    const delayMs = CONTENT_FILTER_RETRY_DELAYS_MS[attemptIndex]!;
    const notBefore = new Date(Date.parse(time) + delayMs).toISOString();
    const intentId = yield* newId;
    const key = yield* newId;

    yield* createDelivery(sql, {
      id: intentId,
      runId: run.id,
      blockId,
      kind: "send",
      cause: "recovery:" + intentId,
      target: { ...runTarget(run), blockId, threadId },
      requestKey: key,
      payload: workerRevisitPayload(
        { environmentId: run.environment_id },
        threadId,
        key,
        CONTENT_FILTER_CONTINUE_MESSAGE,
        block.public_id,
      ),
      contextId: run.context_id,
      retryScope: null,
      recoveryNotBefore: notBefore,
    });

    yield* sql`INSERT INTO report_recoveries(intent_id,attention_id,run_id,block_id,source_execution_id,requested_at,thread_scope,kind,activation_id,attempt,not_before)
      VALUES(${intentId},NULL,${run.id},${blockId},${executionId},${time},${threadId},'content-filter',${activation.id},${attempt},${notBefore})`;

    yield* appendTimelineEvent(sql, {
      kind: "content-filter-retry-scheduled",
      runId: run.id,
      blockId,
      executionId,
      intentId,
      attempt,
      maxAttempts: CONTENT_FILTER_RETRY_DELAYS_MS.length,
      observedAt: time,
    });

    return {
      action: "suppress",
      scheduled: { id: intentId, runId: run.id, deadlineAt: notBefore },
    };
  });
}

function contentFilterDbEligible(sql: SqlClient.SqlClient, runId: string, intentId: string) {
  return Effect.map(
    sql<{ eligible: number }>`SELECT 1 AS eligible
      FROM report_recoveries r
      JOIN operation_intents i ON i.id=r.intent_id
      JOIN runs u ON u.id=r.run_id
      JOIN run_blocks b ON b.run_id=r.run_id AND b.block_id=r.block_id
      WHERE r.intent_id=${intentId} AND r.run_id=${runId} AND r.kind='content-filter'
        AND r.cancelled_at IS NULL AND i.state='pending'
        AND u.gate_open=1 AND u.archived_at IS NULL AND u.settled_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM subflow_invocations si WHERE si.id=b.invocation_id AND si.state<>'active')
        AND r.activation_id=(SELECT id FROM run_activations a WHERE a.run_id=r.run_id AND a.block_id=r.block_id ORDER BY a.rowid DESC LIMIT 1)
        AND NOT EXISTS(SELECT 1 FROM runtime_reports rep WHERE rep.activation_id=r.activation_id AND rep.status='finished')`,
    (rows) => rows.length > 0,
  );
}

function readPendingContentFilterRecoveries(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const current = yield* now;
    const rows = yield* sql<{
      id: string;
      run_id: string;
      not_before: string;
    }>`SELECT r.intent_id AS id, r.run_id, COALESCE(r.not_before, i.recovery_not_before, ${current}) AS not_before
      FROM report_recoveries r
      JOIN operation_intents i ON i.id=r.intent_id
      JOIN runs u ON u.id=r.run_id
      WHERE r.kind='content-filter' AND r.cancelled_at IS NULL AND i.state='pending'
        AND u.archived_at IS NULL AND u.settled_at IS NULL AND u.gate_open=1`;
    return rows.map((row): ScheduledContentFilterRecovery => ({
      id: row.id,
      runId: row.run_id,
      deadlineAt: row.not_before,
    }));
  });
}

function existingDecision(
  runId: string,
  row: {
    cancel_reason: string | null;
    intent_id: string;
    state: string;
    not_before: string | null;
  },
): ContentFilterDecision {
  if (row.cancel_reason === "finished-report") return { action: "suppress" };
  if (row.state === "pending" && row.not_before)
    return {
      action: "suppress",
      scheduled: { id: row.intent_id, runId, deadlineAt: row.not_before },
    };
  return ["reserved", "uncertain", "acknowledged"].includes(row.state)
    ? { action: "suppress" }
    : { action: "raise-problem" };
}
export function openContentFilterRecoveries(database: RunnerDatabase) {
  const { mutate } = database;
  return {
    cancelContentFilterRecovery: (
      runId: string,
      intentId: string,
      blockId: string,
      reason: string,
    ) =>
      mutate(runId, (sql) =>
        Effect.gen(function* () {
          const cancelled = yield* cancelPendingContentFilterIntent(
            sql,
            runId,
            intentId,
            blockId,
            reason,
            yield* now,
          );
          if (cancelled) yield* advanceGeneration(sql, runId);
          return cancelled;
        }),
      ),
    contentFilterEligible: (runId: string, intentId: string) =>
      database.transaction((sql) => contentFilterDbEligible(sql, runId, intentId)),
    pendingContentFilterRecoveries: () =>
      database.transaction((sql) => readPendingContentFilterRecoveries(sql)),
  };
}
