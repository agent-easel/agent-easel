import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { newId } from "../../ids.ts";
import { failure } from "../../result.ts";
import type { RunRow } from "../runner-types.ts";
import { runTarget } from "../runner-types.ts";
import { now } from "../../time.ts";
import { workerRevisitPayload } from "../worker-payloads.ts";
import { settleAttention } from "./attention.ts";
import { blockHasUnresolvedWork, createDelivery } from "./deliveries.ts";
import { guardsHold } from "./guards.ts";
import { settleReportRejections } from "./report-diagnostics.ts";
import type { RunnerDatabase } from "./database.ts";
import { advanceGeneration, appendTimelineEvent } from "./steps.ts";

/** A Request report the caller checked against Run detail and T3. */
type RequestReport = {
  readonly blockId: string;
  readonly threadId: string;
  /** The completed run of the worker thread the report is requested for. */
  readonly executionId: string;
  /** The Block's current activation, which must still be its latest and have no result. */
  readonly activationId: string;
};

/** A Request report link whose recovery chain ended in `executionId`'s report. */
export type RequestReportSettlement = {
  readonly intentId: string;
  readonly attentionId: string | null;
  readonly blockId: string;
  readonly executionId: string;
};

const REQUEST_REPORT_MESSAGE =
  "AgentEasel Request report: assess the existing work without repeating the task. This thread is idle without a result, so do not end this turn on a plain working report. Report finished if the task is complete, continue open work now, or, if only the user can unblock you, report working with needsInput: true and end with your question.";

export function createReportRequest(
  sql: SqlClient.SqlClient,
  run: RunRow,
  request: {
    readonly blockId: string;
    readonly publicId: string;
    readonly threadId: string;
    readonly executionId: string;
    readonly automatic?: { readonly attempt: number; readonly maxAttempts: number };
  },
  time: string,
) {
  return Effect.gen(function* () {
    const { blockId, threadId, executionId, automatic } = request;
    const intentId = yield* newId,
      key = yield* newId;
    const [problem] = yield* sql<{
      id: string;
    }>`SELECT id FROM run_attention WHERE run_id=${run.id} AND block_id=${blockId} AND kind='missing-report' AND execution_id=${executionId} AND settled_at IS NULL`;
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
        REQUEST_REPORT_MESSAGE,
        request.publicId,
      ),
      contextId: run.context_id,
      retryScope: null,
    });
    yield* sql`INSERT INTO report_recoveries(intent_id,attention_id,run_id,block_id,source_execution_id,requested_at,thread_scope,attempt) VALUES(${intentId},${problem?.id ?? null},${run.id},${blockId},${executionId},${time},${threadId},${automatic?.attempt ?? null})`;
    yield* appendTimelineEvent(sql, {
      kind: "report-recovery-requested",
      runId: run.id,
      blockId,
      executionId,
      intentId,
      ...(automatic ? { automatic } : {}),
      observedAt: time,
    });
  });
}

export function openRunRequestReport(database: RunnerDatabase) {
  const ownerToken = database.owner.token;

  function acceptRequestReport(current: RunRow, request: RequestReport) {
    const { blockId, threadId, executionId } = request;
    return database.mutate(current.id, (sql) =>
      Effect.gen(function* () {
        const existing =
          yield* sql`SELECT intent_id FROM report_recoveries WHERE run_id=${current.id} AND block_id=${blockId} AND source_execution_id=${executionId}`;
        if (existing.length) return { ok: true as const, value: undefined };
        if (!(yield* database.runHeldInEnvironment(sql, current, true)))
          return failure(
            "conflict",
            "The Run is stopped, closed, or its T3 Code environment is unavailable.",
          );
        const eligible =
          yield* sql`SELECT r.id FROM runs r JOIN run_blocks b ON b.run_id=r.id JOIN run_executions e ON e.run_id=r.id AND e.block_id=b.block_id AND e.execution_id=b.execution_id
        WHERE r.id=${current.id} AND b.block_id=${blockId} AND b.execution_id=${executionId} AND e.engine_status='completed' AND e.thread_id=${threadId}
        AND NOT EXISTS(SELECT 1 FROM subflow_invocations i WHERE i.id=b.invocation_id AND i.state<>'active')
        AND ${request.activationId}=(SELECT id FROM run_activations WHERE run_id=r.id AND block_id=b.block_id ORDER BY rowid DESC LIMIT 1)
        AND NOT EXISTS(SELECT 1 FROM runtime_reports WHERE activation_id=${request.activationId})`;
        if (!eligible.length || (yield* blockHasUnresolvedWork(sql, current.id, blockId)))
          return failure(
            "conflict",
            "The Run changed or has competing work. Refresh before requesting a report.",
          );
        const [block] = yield* sql<{
          public_id: string;
        }>`SELECT public_id FROM run_blocks WHERE run_id=${current.id} AND block_id=${blockId}`;
        yield* createReportRequest(
          sql,
          current,
          { blockId, publicId: block!.public_id, threadId, executionId },
          yield* now,
        );
        yield* advanceGeneration(sql, current.id);
        return { ok: true as const, value: undefined };
      }),
    );
  }

  const settleRequestReportLinks = (
    current: RunRow,
    generation: number,
    settlements: readonly RequestReportSettlement[],
  ) =>
    database.mutate(current.id, (sql) =>
      Effect.gen(function* () {
        const held = yield* guardsHold(sql, ownerToken, current.id, {
          owner: true,
          notArchived: true,
          liveEnvironment: true,
          gateOpen: true,
          generation,
        });
        if (!held) return;
        const time = yield* now;
        for (const recovery of settlements) {
          yield* settleReportRejections(sql, current.id, recovery.blockId, time);
          yield* sql`UPDATE report_recoveries SET settled_at=${time} WHERE intent_id=${recovery.intentId} AND settled_at IS NULL`;
          if (!recovery.attentionId) continue;
          const pending = yield* sql<{
            id: string;
          }>`SELECT id FROM run_attention WHERE id=${recovery.attentionId} AND settled_at IS NULL`;
          yield* settleAttention(
            sql,
            pending.map((matter) => ({
              id: matter.id,
              runId: current.id,
              blockId: recovery.blockId,
              executionId: recovery.executionId,
            })),
            "recovered-by:" + recovery.executionId,
            time,
          );
        }
        yield* advanceGeneration(sql, current.id);
      }),
    );

  const owesRequestedReport = (runId: string) =>
    database.transaction((sql) =>
      Effect.map(
        sql`SELECT 1 FROM report_recoveries r JOIN operation_intents i ON i.id=r.intent_id
          WHERE r.run_id=${runId} AND r.kind='request-report' AND r.settled_at IS NULL AND i.state<>'cancelled' LIMIT 1`,
        (rows) => rows.length > 0,
      ),
    );

  return { acceptRequestReport, settleRequestReportLinks, owesRequestedReport };
}
