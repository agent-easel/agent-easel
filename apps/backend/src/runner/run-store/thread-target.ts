import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

type RecordedExecution = {
  readonly execution_id: string;
  readonly ordinal: number | null;
  readonly position: number;
};

export function threadStopTarget(sql: SqlClient.SqlClient, runId: string, threadId: string) {
  return Effect.map(
    sql<RecordedExecution>`SELECT execution_id,ordinal,rowid AS position FROM run_executions WHERE run_id=${runId} AND thread_id=${threadId} AND (engine_status IS NOT 'queued' OR activation_id IS NOT NULL)`,
    (rows) => {
      const ordered = rows
        .filter((row) => row.ordinal !== null)
        .reduce<RecordedExecution | null>(
          (best, row) =>
            !best ||
            (row.ordinal ?? 0) > (best.ordinal ?? 0) ||
            (row.ordinal === best.ordinal && row.position > best.position)
              ? row
              : best,
          null,
        );
      const acknowledgedLater = rows
        .filter((row) => row.ordinal === null && row.position > (ordered?.position ?? 0))
        .reduce<RecordedExecution | null>(
          (best, row) => (!best || row.position > best.position ? row : best),
          null,
        );
      return (acknowledgedLater ?? ordered)?.execution_id ?? null;
    },
  );
}
