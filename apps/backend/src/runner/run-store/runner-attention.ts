import { threadHref } from "../../thread-link.ts";
import {
  awaitsReviewInT3,
  runAttentionFlags,
  runBlockWorking,
  type RunAttention,
  type RunBlock,
  type RunDetail,
} from "@agent-easel/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

interface StatusBlock {
  readonly run_id: string;
  readonly block_id: string;
  readonly state: RunBlock["state"];
  readonly freshness: RunBlock["freshness"];
  readonly report_status: RunBlock["reportStatus"];
  readonly engine_status: string | null;
  readonly worker_finished: 0 | 1;
  readonly link: string | null;
}

export function readStatusBlocks(sql: SqlClient.SqlClient, runId?: string) {
  return sql<StatusBlock>`SELECT b.run_id,b.block_id,b.state,b.freshness,b.report_status,b.engine_status,b.worker_finished,b.link
    FROM run_blocks b JOIN runs r ON r.id=b.run_id
    WHERE (${runId ?? null} IS NULL AND r.archived_at IS NULL OR b.run_id=${runId ?? null})
      AND (b.invocation_id IS NOT NULL AND b.template_block_id IS NOT NULL
        OR EXISTS(SELECT 1 FROM flow_revision_blocks f WHERE f.flow_revision_id=r.flow_revision_id AND f.block_id=b.block_id))
    ORDER BY b.rowid`;
}

export function reviewsInT3(block: StatusBlock, progressOverdue: boolean) {
  return awaitsReviewInT3({
    state: block.state,
    reportStatus: block.report_status,
    engineStatus: block.engine_status,
    workerFinished: block.worker_finished === 1,
    progressOverdue,
  });
}

export function readDetailStatusSummary(
  sql: SqlClient.SqlClient,
  run: Pick<RunDetail, "id" | "attention" | "lifecycle" | "settlement" | "workspace">,
  progress: ReadonlyMap<string, { overdue: boolean }>,
) {
  return Effect.gen(function* () {
    const blocks = run.lifecycle === "active" ? yield* readStatusBlocks(sql, run.id) : [];
    const reviews = (run.settlement === null ? blocks : []).filter((block) =>
      reviewsInT3(block, progress.get(block.block_id)?.overdue ?? false),
    );
    const flags = runAttentionFlags(
      {
        lifecycle: run.lifecycle,
        settling: run.settlement !== null,
        workspaceFailed: run.workspace.mode === "worktree" && run.workspace.state === "failed",
        reviewInT3: reviews.length > 0,
      },
      run.attention.filter((matter) => matter.settledAt === null),
    );
    return {
      ...flags,
      reviewLink: threadHref(reviews.find((block) => block.link)?.link ?? null),
      working: blocks.some((block) => runBlockWorking(block.state)),
    };
  });
}
/** Every attention matter, newest first. A Run-level matter has no Block, link or observation:
 * it is Factory's own record, so it reads fresh. */
export function attentionRows(sql: SqlClient.SqlClient, runId?: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<{
      id: string;
      binding_id: string | null;
      invocation_id: string | null;
      run_id: string;
      title: string;
      block_id: string | null;
      name: string | null;
      execution_id: string;
      kind: RunAttention["kind"];
      native_request_id: string | null;
      occurrence_id: string | null;
      link: string | null;
      freshness: RunAttention["freshness"];
      appeared_at: string;
      settled_at: string | null;
      settlement_reason: string | null;
      message: string | null;
    }>`
      SELECT a.*,CASE WHEN a.kind='subflow-stop-unresolved' THEN a.execution_id ELSE b.invocation_id END AS invocation_id,t.title,b.name,CASE WHEN a.binding_id IS NOT NULL THEN binding.link ELSE b.link END AS link,
      CASE WHEN a.block_id IS NULL THEN 'fresh' ELSE b.freshness END AS freshness FROM run_attention a JOIN runs r ON r.id=a.run_id
      JOIN tasks t ON t.id=r.task_id LEFT JOIN run_blocks b ON b.run_id=a.run_id AND b.block_id=a.block_id
      LEFT JOIN run_thread_bindings binding ON binding.id=a.binding_id
      WHERE (${runId ?? null} IS NULL OR a.run_id=${runId ?? null}) ORDER BY a.appeared_at DESC,a.rowid DESC`;
    return rows.map((attentionEntry) => ({
      id: attentionEntry.id,
      ...(attentionEntry.invocation_id ? { invocationId: attentionEntry.invocation_id } : {}),
      ...(attentionEntry.binding_id ? { bindingId: attentionEntry.binding_id } : {}),
      runId: attentionEntry.run_id,
      taskTitle: attentionEntry.title,
      blockId: attentionEntry.block_id,
      blockName: attentionEntry.name,
      executionId: attentionEntry.execution_id,
      kind: attentionEntry.kind,
      nativeRequestId: attentionEntry.native_request_id,
      occurrenceId: attentionEntry.occurrence_id,
      link: threadHref(attentionEntry.link),
      freshness: attentionEntry.freshness,
      appearedAt: attentionEntry.appeared_at,
      settledAt: attentionEntry.settled_at,
      settlementReason: attentionEntry.settlement_reason,
      message: attentionEntry.message,
    }));
  });
}
