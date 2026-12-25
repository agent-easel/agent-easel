import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { RunImageMimeType } from "@agent-easel/contracts";
import { definitionsAtBlock } from "./run-definitions.ts";
import { progressOverdueSince } from "./current-report.ts";
import { activeArrivalVisitPredicate } from "./handoffs.ts";
import type { BlockRow } from "../runner-types.ts";
import type { RunnerDatabase } from "./database.ts";

type ImageRow = {
  image_id: string;
  ordinal: number;
  name: string;
  mime_type: RunImageMimeType;
  size_bytes: number;
};

export function openRunReads(database: RunnerDatabase) {
  const { run, transaction } = database;
  return {
    invocationStopAlreadyRequested: (runId: string, threadId: string) =>
      transaction((sql) =>
        Effect.map(
          sql`SELECT 1 FROM subflow_worker_stops s JOIN subflow_invocations i ON i.id=s.invocation_id
        WHERE i.run_id=${runId} AND s.thread_id=${threadId} AND s.execution_id IS (
          SELECT execution_id FROM run_executions WHERE run_id=${runId} AND thread_id=${threadId}
          ORDER BY ordinal DESC,rowid DESC LIMIT 1)`,
          (rows) => rows.length > 0,
        ),
      ),
    invocationInput: (invocationId: string) =>
      transaction((sql) =>
        Effect.map(
          sql<{
            input: string;
            entry_input: number;
            state: string;
            number: number;
          }>`SELECT input,entry_input,state,number FROM subflow_invocations WHERE id=${invocationId}`,
          ([row]) => row,
        ),
      ),
    progressOverdueSince: (since: number, at: number) =>
      transaction((sql) => progressOverdueSince(sql, since, at)),
    routedMessage: (runId: string, blockId: string, cause: string) =>
      transaction((sql) =>
        Effect.map(
          sql<{
            message: string | null;
          }>`WITH RECURSIVE chain(occurrence_id,wait_arrival_id,condition_arrival_id,join_round_id,cause) AS (
        SELECT i.occurrence_id,i.wait_arrival_id,i.condition_arrival_id,i.join_round_id,i.cause
        FROM operation_intents i
        JOIN run_activations a ON a.run_id=i.run_id AND a.block_id=i.block_id AND a.cause=i.cause
        JOIN run_blocks b ON b.run_id=a.run_id AND b.block_id=a.block_id
        JOIN runs r ON r.id=a.run_id
        LEFT JOIN continuation_visits v ON v.activation_id=a.id
        WHERE i.run_id=${runId} AND i.block_id=${blockId} AND i.cause=${cause}
        AND a.rowid=(SELECT MAX(l.rowid) FROM run_activations l WHERE l.run_id=a.run_id AND l.block_id=a.block_id)
        AND ${activeArrivalVisitPredicate(sql)}
        UNION ALL
        SELECT prev.occurrence_id,prev.wait_arrival_id,prev.condition_arrival_id,prev.join_round_id,prev.cause
        FROM chain c
        JOIN continuation_visits cv ON cv.run_id=${runId} AND cv.kind='pass-through' AND c.cause LIKE 'pass:' || cv.id || '/%'
        JOIN operation_intents prev ON prev.id=cv.incoming_intent_id
      )
      SELECT COALESCE(h.answer_message,w.message,j.message,c.message,p.result_message,x.output) AS message
      FROM chain
      LEFT JOIN human_occurrences h ON h.id=chain.occurrence_id AND h.run_id=${runId}
      LEFT JOIN wait_arrivals w ON w.id=chain.wait_arrival_id AND w.run_id=${runId}
      LEFT JOIN join_rounds j ON j.id=chain.join_round_id AND j.run_id=${runId}
      LEFT JOIN condition_arrivals c ON c.id=chain.condition_arrival_id AND c.run_id=${runId}
      LEFT JOIN runtime_reports p ON p.run_id=${runId} AND chain.cause LIKE 'report:' || p.id || '/%'
      LEFT JOIN subflow_results x ON chain.cause LIKE 'subflow:' || x.invocation_id || '/%'
      WHERE chain.cause NOT LIKE 'pass:%'`,
          ([row]) => row?.message ?? null,
        ),
      ),
    subflowReturnMessage: (runId: string, invocationId: string) =>
      transaction((sql) =>
        Effect.map(
          sql<{
            output: string | null;
          }>`SELECT x.output FROM subflow_results x JOIN subflow_invocations v ON v.id=x.invocation_id
        WHERE v.run_id=${runId} AND v.id=${invocationId} AND x.released_at IS NOT NULL`,
          ([row]) => (row ? (row.output ?? "") : null),
        ),
      ),
    definitionsAtBlock: (run: Parameters<typeof definitionsAtBlock>[1], blockId: string) =>
      transaction((sql) => definitionsAtBlock(sql, run, blockId)),
    acceptedStart: (requestId: string) =>
      run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return (yield* sql<{
            id: string;
            request_fingerprint: string;
            created_at: string;
          }>`SELECT id,request_fingerprint,created_at FROM runs WHERE request_id=${requestId}`)[0];
        }),
      ),
    /** The Human occurrence an attributed answer request applied to, if it did. */
    answeredByRequest: (requestId: string) =>
      transaction((sql) =>
        Effect.map(
          sql<{
            run_id: string;
          }>`SELECT run_id FROM human_occurrences WHERE answer_request_id=${requestId}`,
          (rows) => rows[0],
        ),
      ),
    /** The Run an attributed Archive request archived, if it did. */
    archivedByRequest: (requestId: string) =>
      transaction((sql) =>
        Effect.map(
          sql<{ id: string }>`SELECT id FROM runs WHERE archive_request_id=${requestId}`,
          (rows) => rows[0],
        ),
      ),
    readBlock: (runId: string, blockId: string) =>
      transaction((sql) =>
        Effect.map(
          sql<BlockRow>`SELECT * FROM run_blocks WHERE run_id=${runId} AND block_id=${blockId}`,
          (rows) => rows[0],
        ),
      ),
    boundWorkerThreads: (environmentId: string) =>
      transaction((sql) =>
        Effect.map(
          sql<{
            thread_id: string;
          }>`SELECT thread_id FROM run_thread_bindings WHERE environment_id=${environmentId}`,
          (rows) => new Set(rows.map((row) => row.thread_id)),
        ),
      ),
    blocksWithWorkers: (runId: string) =>
      run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql<BlockRow>`SELECT b.* FROM run_blocks b WHERE b.run_id=${runId} AND b.thread_id IS NOT NULL
            AND (NOT EXISTS(SELECT 1 FROM subflow_invocations i WHERE i.id=b.invocation_id AND i.state<>'active')
              OR EXISTS(SELECT 1 FROM continuation_visits v JOIN run_thread_bindings t ON t.id=v.binding_id
                WHERE v.run_id=b.run_id AND t.thread_id=b.thread_id AND v.state='sent'))`;
        }),
      ),
    executionFailureChecked: (runId: string, threadId: string, executionId: string) =>
      transaction((sql) =>
        Effect.map(
          sql`SELECT 1 FROM run_executions WHERE run_id=${runId} AND thread_id=${threadId} AND execution_id=${executionId} AND failure_reason IS NOT NULL LIMIT 1`,
          (rows) => rows.length > 0,
        ),
      ),
    recoverySource: (intentId: string) =>
      run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return (yield* sql<{
            source_execution_id: string;
            kind: "request-report" | "content-filter";
            activation_id: string | null;
            not_before: string | null;
            cancelled_at: string | null;
          }>`SELECT source_execution_id,kind,activation_id,not_before,cancelled_at FROM report_recoveries WHERE intent_id=${intentId}`)[0];
        }),
      ),
    blockImages: (runId: string) =>
      transaction(
        (sql) =>
          sql<ImageRow>`SELECT image_id, ordinal, name, mime_type, size_bytes FROM run_images WHERE run_id=${runId} ORDER BY ordinal`,
      ),
    blockImage: (runId: string, imageId: string) =>
      transaction((sql) =>
        Effect.map(
          sql<
            ImageRow & { sha256: string }
          >`SELECT image_id, ordinal, name, mime_type, size_bytes, sha256 FROM run_images WHERE run_id=${runId} AND image_id=${imageId}`,
          (rows) => rows[0],
        ),
      ),
  };
}
