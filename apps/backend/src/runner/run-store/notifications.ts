import type { RunNotification } from "@agent-easel/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

export function latestNotifications(sql: SqlClient.SqlClient) {
  return Effect.map(
    sql<RunNotification & { readonly runId: string }>`WITH RECURSIVE
      sent(run_id,block_id,sequence) AS (
        SELECT e.run_id,e.block_id,MAX(e.sequence) FROM run_events e JOIN runs r ON r.id=e.run_id
        WHERE e.kind='notification-sent' AND r.archived_at IS NULL GROUP BY e.run_id,e.block_id),
      placement(sequence,block_id,parent_id) AS (
        SELECT s.sequence,s.block_id,b.invocation_id FROM sent s JOIN run_blocks b ON b.run_id=s.run_id AND b.block_id=s.block_id
        UNION ALL
        SELECT p.sequence,i.placement_block_id,i.parent_id FROM placement p JOIN subflow_invocations i ON i.id=p.parent_id)
      SELECT s.run_id AS runId,p.block_id AS blockId,b.name AS blockName,f.message,e.observed_at AS sentAt
      FROM sent s JOIN run_events e ON e.sequence=s.sequence
      JOIN placement p ON p.sequence=s.sequence AND p.parent_id IS NULL
      JOIN run_blocks b ON b.run_id=s.run_id AND b.block_id=s.block_id
      JOIN runs r ON r.id=s.run_id
      LEFT JOIN subflow_invocations i ON i.id=b.invocation_id
      LEFT JOIN run_subflow_revisions v ON v.run_id=i.run_id AND v.flow_id=i.flow_id
      JOIN flow_revision_blocks f ON f.flow_revision_id=COALESCE(v.flow_revision_id,r.flow_revision_id) AND f.block_id=COALESCE(b.template_block_id,b.block_id)
      ORDER BY s.sequence`,
    (rows) => {
      const byRun = new Map<string, RunNotification[]>();
      for (const { runId, ...notification } of rows) {
        const entries = byRun.get(runId) ?? [];
        entries.push(notification);
        byRun.set(runId, entries);
      }
      return byRun;
    },
  );
}
