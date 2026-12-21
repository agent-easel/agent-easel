import type { FlowBlock } from "@agent-easel/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { now } from "../../time.ts";
import {
  compactSubflowWorkerThreadTitle,
  compactTitleThreadTitle,
  compactWorkerThreadTitle,
  titleThreadLaunchTitle,
  workerThreadTitle,
  workerTitleRequestId,
} from "../worker-title.ts";
import type { RunnerDatabase } from "./database.ts";
import { readFlowRevision } from "../../flow-revisions.ts";
import { guardsHold } from "./guards.ts";

export type GroupingIn = (target: {
  readonly endpoint: string;
  readonly environmentId: string;
}) => "supported" | "lost" | "unknown";

type TitleRun = {
  readonly id: string;
  readonly number: number | null;
  readonly title: string;
  readonly flow_revision_id: string;
  readonly archived_at: string | null;
};

export type TitleKind = "binding" | "thread";
const titleKinds = ["binding", "thread"] as const satisfies readonly TitleKind[];
const titleTables = { binding: "run_thread_bindings", thread: "run_title_generations" } as const;
const titleScopes = { binding: "role='worker'", thread: "thread_id IS NOT NULL" } as const;
const tableOf = (sql: SqlClient.SqlClient, kind: TitleKind) => sql.literal(titleTables[kind]);
const scopeOf = (sql: SqlClient.SqlClient, kind: TitleKind) => sql.literal(titleScopes[kind]);
const aliasedScopeOf = (sql: SqlClient.SqlClient, kind: TitleKind) =>
  sql.literal(`b.${titleScopes[kind]}`);

type TitleFields = {
  readonly id: string;
  readonly title_acknowledged: string | null;
  readonly title_disposition: string | null;
  readonly title_inflight_request_id: string | null;
  readonly title_sync_state: string | null;
  readonly title_target: string | null;
  readonly title_rename_revision: number;
  readonly title_naming: string;
  readonly title_target_compact: number;
  readonly title_compact_queued: number;
  readonly title_compact_sent: number;
  readonly group_membership: string | null;
};
type TitleBinding = TitleFields & { readonly kind: "binding"; readonly block_id: string };
type TitleThread = TitleFields & { readonly kind: "thread" };
type TitleRecord = TitleBinding | TitleThread;
type TitleRef = Pick<TitleRecord, "id" | "kind">;

const titleFieldColumns =
  "id,title_acknowledged,title_disposition,title_sync_state,title_inflight_request_id,title_target,title_rename_revision,title_naming,title_target_compact,title_compact_queued,title_compact_sent,group_membership";
const titleBindingColumns = `${titleFieldColumns},block_id,'binding' AS kind`;
const titleThreadColumns = `${titleFieldColumns},'thread' AS kind`;
const compactCandidateFilter =
  "title_naming='full' AND group_membership IS NOT 'left' AND group_other_observed=0 AND title_target_compact=0 AND title_compact_queued=0 AND title_sync_state IS NOT 'retired'";

export type WorkerTitleSyncClaim = {
  readonly kind: TitleKind;
  readonly recordId: string;
  readonly runId: string;
  readonly threadId: string;
  readonly revision: number;
  readonly title: string;
  readonly requestId: string;
  readonly compact: number;
  readonly attempt: number;
  readonly lastDispatchedKey: string | null;
  readonly contextId: string;
  readonly authorizationIdentity: string;
  readonly endpoint: string;
  readonly environmentId: string;
};
type TitleBlocks = readonly Pick<FlowBlock, "id" | "kind" | "name">[];

function rootAgent(blocks: TitleBlocks, blockId: string) {
  const block = blocks.find((entry) => entry.id === blockId);
  return block?.kind === "agent";
}

function targetTitleUnderNewRevision(
  sql: SqlClient.SqlClient,
  binding: Pick<TitleRecord, "id" | "kind" | "title_rename_revision">,
  state: string,
  title: string,
  {
    compact = false,
    compactFollows,
  }: { readonly compact?: boolean; readonly compactFollows?: boolean } = {},
) {
  const revision = binding.title_rename_revision + 1;
  return sql`UPDATE ${tableOf(sql, binding.kind)} SET title_sync_state=${state},title_target=${title},
    title_target_compact=${Number(compact)},
    title_compact_queued=${compactFollows === undefined ? sql.literal("title_compact_queued") : Number(compactFollows)},
    title_target_revision=${revision},title_rename_revision=${revision},
    title_request_id=${workerTitleRequestId(binding.id, revision)},title_not_before=NULL,title_attempt=0,
    title_inflight_revision=CASE WHEN title_inflight_request_id IS NOT NULL THEN title_inflight_revision END
    WHERE id=${binding.id}`;
}

function queueBinding(
  sql: SqlClient.SqlClient,
  run: TitleRun,
  blocks: TitleBlocks,
  binding: TitleBinding,
) {
  return Effect.gen(function* () {
    if (binding.title_sync_state === "retired") return;
    if (binding.title_naming === "compact" || movedOutOfGroup(binding)) return;
    const subject = yield* bindingSubject(sql, run, blocks, binding);
    const desired = fullTitleOf(subject);
    if (desired === undefined) return;
    const kept = keptState(binding);
    const unchanged = binding.title_disposition === null && desired === binding.title_acknowledged;
    const compactUnacknowledged = binding.title_target_compact && binding.title_sync_state !== null;
    if (compactUnacknowledged) {
      if (!unchanged) yield* targetFullTitleBeforeCompact(sql, binding, kept ?? "pending", desired);
      return;
    }
    const retryingSameRevision =
      binding.title_sync_state !== null && desired === binding.title_target;
    if (retryingSameRevision) return;
    if (kept || !unchanged) {
      yield* targetTitleUnderNewRevision(sql, binding, kept ?? "pending", desired);
      return;
    }
    yield* clearTarget(sql, binding);
  });
}

type SubflowTitleContext = {
  readonly blocks: TitleBlocks;
  readonly templateBlockId: string;
  readonly name: string;
  readonly ordinal: number;
};

type TitleSubject = {
  readonly run: TitleRun;
  readonly blocks: TitleBlocks;
  readonly binding: TitleRecord;
  readonly subflow?: SubflowTitleContext | undefined;
};

function compactTitleOf({ run, blocks, binding, subflow }: TitleSubject) {
  if (binding.kind === "thread") return compactTitleThreadTitle(run);
  return subflow
    ? compactSubflowWorkerThreadTitle(run, subflow.blocks, subflow.templateBlockId, subflow)
    : compactWorkerThreadTitle(run, blocks, binding.block_id);
}

function fullTitleOf({ run, blocks, binding, subflow }: TitleSubject) {
  if (binding.kind === "thread") return titleThreadLaunchTitle(run);
  if (rootAgent(blocks, binding.block_id)) return workerThreadTitle(run, blocks, binding.block_id);
  if (
    subflow &&
    binding.title_naming !== "legacy" &&
    rootAgent(subflow.blocks, subflow.templateBlockId)
  )
    return workerThreadTitle(
      run,
      subflow.blocks,
      subflow.templateBlockId,
      " · " + binding.block_id,
    );
  return undefined;
}

function compactEligible({ blocks, binding, subflow }: TitleSubject) {
  if (binding.kind === "thread") return true;
  if (!subflow) return rootAgent(blocks, binding.block_id);
  return rootAgent(subflow.blocks, subflow.templateBlockId);
}

function targetFullTitleBeforeCompact(
  sql: SqlClient.SqlClient,
  binding: TitleRecord,
  state: string,
  title: string,
) {
  return targetTitleUnderNewRevision(sql, binding, state, title, { compactFollows: true });
}

function targetCompactTitle(sql: SqlClient.SqlClient, subject: TitleSubject) {
  const { binding } = subject;
  const compact = compactTitleOf(subject);
  if (
    binding.title_sync_state === null &&
    binding.title_disposition === null &&
    binding.title_acknowledged === compact
  )
    return sql`UPDATE ${tableOf(sql, binding.kind)} SET title_naming='compact',title_compact_queued=0 WHERE id=${binding.id}`.pipe(
      Effect.as(false),
    );
  return targetTitleUnderNewRevision(sql, binding, "pending", compact, {
    compact: true,
    compactFollows: false,
  }).pipe(Effect.as(true));
}

function movedOutOfGroup(binding: Pick<TitleRecord, "title_naming" | "group_membership">) {
  return binding.title_naming !== "legacy" && binding.group_membership === "left";
}

function compactMayBeOnThread(binding: Pick<TitleRecord, "title_naming" | "title_compact_sent">) {
  return binding.title_naming === "compact" || binding.title_compact_sent === 1;
}

function keptState(binding: Pick<TitleRecord, "title_sync_state" | "title_inflight_request_id">) {
  return binding.title_sync_state === "paused" || binding.title_inflight_request_id !== null
    ? binding.title_sync_state
    : null;
}

const clearedTarget = `title_sync_state=NULL,title_target=NULL,title_target_compact=0,
  title_compact_queued=0,title_target_revision=NULL,title_request_id=NULL,title_not_before=NULL,title_attempt=0,
  title_inflight_revision=NULL`;

function clearUnsentTarget(sql: SqlClient.SqlClient, record: TitleRef, condition = "") {
  return sql`UPDATE ${tableOf(sql, record.kind)} SET ${sql.literal(clearedTarget)},title_inflight_request_id=NULL
    WHERE id=${record.id} AND title_inflight_request_id IS NULL
      AND title_sync_state IN ('pending','paused','inflight') ${sql.literal(condition)} RETURNING id`;
}

function clearTarget(sql: SqlClient.SqlClient, record: TitleRef) {
  return sql`UPDATE ${tableOf(sql, record.kind)} SET ${sql.literal(clearedTarget)} WHERE id=${record.id}`;
}

export function queueWorkerTitleSync(
  sql: SqlClient.SqlClient,
  runId: string,
  groupingIn: GroupingIn,
) {
  return Effect.gen(function* () {
    const [run] =
      yield* sql<TitleRun>`SELECT id,number,title,flow_revision_id,archived_at FROM runs WHERE id=${runId}`;
    if (!run || run.archived_at) return;
    const [accepted] = yield* sql<{ endpoint: string; environmentId: string }>`
      SELECT c.endpoint,c.environment_id AS environmentId FROM runs r
      JOIN t3_authorization_contexts c ON c.id=r.context_id WHERE r.id=${runId}`;
    const grouping = accepted ? groupingIn(accepted) : "unknown";
    yield* sql`UPDATE runs SET group_title_revision=group_title_revision+1,
      group_restore_revision=CASE ${grouping} WHEN 'lost' THEN group_title_revision+1
        WHEN 'supported' THEN 0 ELSE group_restore_revision END
      WHERE id=${runId}`;
    const flow = yield* readFlowRevision(sql, run.flow_revision_id);
    const bindings = yield* sql<TitleBinding>`SELECT ${sql.literal(titleBindingColumns)}
      FROM run_thread_bindings WHERE run_id=${runId} AND role='worker'`;
    for (const binding of bindings) yield* queueBinding(sql, run, flow.graph.blocks, binding);
  });
}

export function baselineWorkerTitle(
  sql: SqlClient.SqlClient,
  runId: string,
  bindingId: string,
  launchTitle: string,
) {
  return Effect.gen(function* () {
    const subject = yield* titleSubject(
      sql,
      sql<TitleBinding>`SELECT ${sql.literal(titleBindingColumns)} FROM run_thread_bindings
        WHERE id=${bindingId} AND role='worker' AND title_synced_revision IS NULL
          AND title_sync_state IS NULL AND title_acknowledged IS NULL`,
      runId,
    );
    if (!subject) return;
    const desired = fullTitleOf(subject);
    if (desired === undefined) return;
    const pending = desired !== launchTitle;
    const [binding] = yield* sql<Pick<TitleBinding, "id" | "kind" | "title_rename_revision">>`
      UPDATE run_thread_bindings SET title_acknowledged=${launchTitle},title_disposition=NULL,
        title_synced_revision=CASE WHEN ${Number(pending)} THEN NULL ELSE title_rename_revision END
      WHERE id=${bindingId} AND role='worker' AND title_synced_revision IS NULL
        AND title_sync_state IS NULL AND title_acknowledged IS NULL
      RETURNING id,'binding' AS kind,title_rename_revision`;
    if (binding && pending) yield* targetTitleUnderNewRevision(sql, binding, "pending", desired);
  });
}

export function cancelWorkerTitleSync(sql: SqlClient.SqlClient, runId: string) {
  return Effect.forEach(
    titleKinds,
    (kind) =>
      sql`UPDATE ${tableOf(sql, kind)} SET title_sync_state=NULL,title_target=NULL,title_target_compact=0,title_compact_queued=0,title_target_revision=NULL,title_request_id=NULL,title_not_before=NULL,title_inflight_request_id=NULL,title_inflight_revision=NULL WHERE run_id=${runId} AND ${scopeOf(sql, kind)} AND title_sync_state IN ('pending','paused','inflight')`,
    { discard: true },
  );
}

export function resumeWorkerTitleClaims(sql: SqlClient.SqlClient) {
  return Effect.forEach(
    titleKinds,
    (kind) => sql`UPDATE ${tableOf(sql, kind)} SET title_sync_state='pending',
    title_disposition=CASE WHEN title_inflight_request_id IS NULL THEN title_disposition ELSE 'unavailable' END,
    title_last_dispatched_key=COALESCE(title_inflight_request_id,title_last_dispatched_key),
    title_inflight_revision=NULL,title_inflight_request_id=NULL WHERE title_sync_state='inflight'`,
    { discard: true },
  );
}

type StoredGroupMembership = "assigned" | "left" | null;
type RecordedGroupMembership = StoredGroupMembership | "unconfirmed" | "other-observed";

type GroupMembershipState = {
  group_membership: StoredGroupMembership;
  group_assignment_sent: number;
  group_other_observed: number;
};

function recordedGroupMembership(row: GroupMembershipState): RecordedGroupMembership {
  if (row.group_membership === "left") return "left";
  if (row.group_other_observed) return "other-observed";
  return row.group_membership ?? (row.group_assignment_sent ? "unconfirmed" : null);
}

type ClaimState = GroupMembershipState & {
  title_naming: string;
  title_target_compact: number;
  title_compact_queued: number;
  title_inflight_request_id: string | null;
  title_attempt: number;
  title_target_revision: number;
  title_target: string;
  title_acknowledged: string | null;
  title_disposition: string | null;
};

function supersededByAcknowledgedTitle(claim: WorkerTitleSyncClaim, row: ClaimState) {
  return (
    row.title_target_revision > claim.revision &&
    row.title_disposition === null &&
    row.title_target === row.title_acknowledged
  );
}

function finishRename(
  sql: SqlClient.SqlClient,
  claim: WorkerTitleSyncClaim,
  row: ClaimState,
  acknowledged: string | null,
  { replied }: { readonly replied: boolean },
) {
  const satisfied =
    row.title_target === acknowledged && (!replied || row.title_target_revision === claim.revision);
  const compacted =
    (satisfied && row.title_target_compact === 1) ||
    (claim.compact === 1 && acknowledged === claim.title);
  const restoring = row.title_naming === "restored";
  const pending =
    row.title_target_revision > claim.revision && !satisfied && (!compacted || restoring);
  const syncedRevision = satisfied ? row.title_target_revision : claim.revision;
  const finished = sql`UPDATE ${tableOf(sql, claim.kind)} SET
    title_naming=CASE WHEN ${Number(compacted)} AND title_naming='full' THEN 'compact' ELSE title_naming END,
    title_target_compact=CASE WHEN ${Number(pending)} THEN title_target_compact ELSE 0 END,
    title_compact_queued=CASE WHEN ${Number(pending)} THEN title_compact_queued ELSE 0 END,
    title_acknowledged=COALESCE(${acknowledged},title_acknowledged),
    title_synced_revision=CASE WHEN ${acknowledged} IS NOT NULL THEN ${syncedRevision} ELSE title_synced_revision END,
    title_sync_state=${pending ? "pending" : null},
    title_inflight_revision=NULL,title_inflight_request_id=NULL,title_attempt=0,title_not_before=NULL,
    title_disposition=${acknowledged === null ? "superseded" : null},
    title_target=CASE WHEN ${Number(pending)} THEN title_target END,
    title_request_id=CASE WHEN ${Number(pending)} THEN title_request_id END,
    title_target_revision=CASE WHEN ${Number(pending)} THEN title_target_revision END
    WHERE id=${claim.recordId}`;
  return Effect.gen(function* () {
    yield* finished;
    if (pending || compacted || !row.title_compact_queued) return pending;
    const subject = yield* recordSubject(sql, claim.runId, claim);
    return subject?.binding.title_naming === "full" && (yield* targetCompactTitle(sql, subject));
  });
}

function bindingSubject(
  sql: SqlClient.SqlClient,
  run: TitleRun,
  blocks: TitleBlocks,
  binding: TitleBinding,
): Effect.Effect<TitleSubject, unknown> {
  if (blocks.some((block) => block.id === binding.block_id))
    return Effect.succeed({ run, binding, blocks });
  return Effect.map(subflowTitleContext(sql, run.id, binding), (subflow) => ({
    run,
    binding,
    blocks,
    subflow,
  }));
}

function titleSubject(
  sql: SqlClient.SqlClient,
  bindingWhere: Effect.Effect<readonly TitleBinding[], unknown>,
  runId: string,
): Effect.Effect<TitleSubject | undefined, unknown> {
  return Effect.gen(function* () {
    const [run] =
      yield* sql<TitleRun>`SELECT id,number,title,flow_revision_id,archived_at FROM runs WHERE id=${runId}`;
    if (!run || run.archived_at) return undefined;
    const [binding] = yield* bindingWhere;
    if (!binding) return undefined;
    const flow = yield* readFlowRevision(sql, run.flow_revision_id);
    return yield* bindingSubject(sql, run, flow.graph.blocks, binding);
  });
}

function threadSubject(
  sql: SqlClient.SqlClient,
  threadWhere: Effect.Effect<readonly TitleThread[], unknown>,
  runId: string,
): Effect.Effect<TitleSubject | undefined, unknown> {
  return Effect.gen(function* () {
    const [run] =
      yield* sql<TitleRun>`SELECT id,number,title,flow_revision_id,archived_at FROM runs WHERE id=${runId}`;
    if (!run || run.archived_at) return undefined;
    const [binding] = yield* threadWhere;
    return binding ? { run, binding, blocks: [] } : undefined;
  });
}

function subflowTitleContext(
  sql: SqlClient.SqlClient,
  runId: string,
  binding: Pick<TitleBinding, "block_id">,
): Effect.Effect<SubflowTitleContext | undefined, unknown> {
  return Effect.gen(function* () {
    const [placed] = yield* sql<{
      template_block_id: string;
      flow_revision_id: string;
      name: string;
      display_ordinal: number;
    }>`SELECT b.template_block_id,c.flow_revision_id,p.name,i.display_ordinal
      FROM run_blocks b JOIN subflow_invocations i ON i.id=b.invocation_id
      JOIN run_subflow_revisions c ON c.run_id=i.run_id AND c.flow_id=i.flow_id
      JOIN run_blocks p ON p.run_id=i.run_id AND p.block_id=i.placement_block_id
      WHERE b.run_id=${runId} AND b.block_id=${binding.block_id}
        AND b.template_block_id IS NOT NULL AND i.display_ordinal IS NOT NULL`;
    if (!placed) return undefined;
    const flow = yield* readFlowRevision(sql, placed.flow_revision_id);
    return {
      blocks: flow.graph.blocks,
      templateBlockId: placed.template_block_id,
      name: placed.name,
      ordinal: placed.display_ordinal,
    };
  });
}

function recordSubject(
  sql: SqlClient.SqlClient,
  runId: string,
  record: TitleRef | WorkerTitleSyncClaim,
) {
  const id = "recordId" in record ? record.recordId : record.id;
  return record.kind === "binding"
    ? titleSubject(
        sql,
        sql<TitleBinding>`SELECT ${sql.literal(titleBindingColumns)} FROM run_thread_bindings WHERE id=${id}`,
        runId,
      )
    : threadSubject(
        sql,
        sql<TitleThread>`SELECT ${sql.literal(titleThreadColumns)} FROM run_title_generations WHERE id=${id}`,
        runId,
      );
}

function compactCandidate(sql: SqlClient.SqlClient, runId: string, threadId: string) {
  return Effect.gen(function* () {
    const worker = yield* titleSubject(
      sql,
      sql<TitleBinding>`SELECT ${sql.literal(titleBindingColumns)} FROM run_thread_bindings
        WHERE run_id=${runId} AND thread_id=${threadId} AND role='worker' AND ${sql.literal(compactCandidateFilter)}`,
      runId,
    );
    const subject =
      worker ??
      (yield* threadSubject(
        sql,
        sql<TitleThread>`SELECT ${sql.literal(titleThreadColumns)} FROM run_title_generations
          WHERE run_id=${runId} AND thread_id=${threadId} AND ${sql.literal(compactCandidateFilter)}`,
        runId,
      ));
    return subject && compactEligible(subject) ? subject : undefined;
  });
}

export function openWorkerTitles(database: RunnerDatabase) {
  const requestCompactWorkerTitle = (runId: string, threadId: string) =>
    database.mutate(
      runId,
      (sql) =>
        Effect.gen(function* () {
          const subject = yield* compactCandidate(sql, runId, threadId);
          if (!subject) return false;
          yield* sql`UPDATE ${tableOf(sql, subject.binding.kind)} SET group_membership='assigned' WHERE id=${subject.binding.id}`;
          const fullTitleUnacknowledged = subject.binding.title_sync_state !== null;
          if (fullTitleUnacknowledged) {
            yield* sql`UPDATE ${tableOf(sql, subject.binding.kind)} SET title_compact_queued=1 WHERE id=${subject.binding.id}`;
            return false;
          }
          return yield* targetCompactTitle(sql, subject);
        }),
      Boolean,
    );

  const markWorkerGroupAssigned = (
    runId: string,
    threadId: string,
    { verifiedObservation }: { readonly verifiedObservation?: number } = {},
  ) =>
    database.mutate(
      runId,
      (sql) =>
        Effect.forEach(
          titleKinds,
          (kind) =>
            verifiedObservation !== undefined
              ? sql`UPDATE ${tableOf(sql, kind)} SET group_membership='assigned',group_other_observed=0
                  WHERE run_id=${runId} AND thread_id=${threadId} AND ${scopeOf(sql, kind)}
                    AND title_naming!='legacy' AND group_membership IS NOT 'left'
                    AND (group_other_observed=0 OR group_other_observed_revision=${verifiedObservation})`
              : sql`UPDATE ${tableOf(sql, kind)} SET group_membership='assigned'
                  WHERE run_id=${runId} AND thread_id=${threadId} AND ${scopeOf(sql, kind)}
                    AND title_naming!='legacy' AND group_membership IS NULL AND group_other_observed=0`,
          { discard: true },
        ),
      () => false,
    );

  const observeOtherWorkerGroup = (runId: string, threadId: string) =>
    database.mutate(
      runId,
      (sql) =>
        Effect.forEach(
          titleKinds,
          (kind) =>
            sql`UPDATE ${tableOf(sql, kind)}
              SET group_other_observed=1,group_other_observed_revision=group_other_observed_revision+1,title_compact_queued=0
              WHERE run_id=${runId} AND thread_id=${threadId} AND ${scopeOf(sql, kind)}
                AND title_naming!='legacy' AND group_membership IS NOT 'left'
                AND (group_membership='assigned' OR group_assignment_sent=1)`,
          { discard: true },
        ),
      () => false,
    );

  const leaveWorkerGroup = (
    runId: string,
    threadId: string,
    { onlyIfClaimed = false }: { readonly onlyIfClaimed?: boolean } = {},
  ) =>
    database.mutate(
      runId,
      (sql) =>
        Effect.gen(function* () {
          let leftAny = false;
          const claimGuard = onlyIfClaimed
            ? "AND (group_membership='assigned' OR group_assignment_sent=1)"
            : "";
          for (const kind of titleKinds) {
            const [left] = yield* sql<{ id: string; dispatched: number }>`
              UPDATE ${tableOf(sql, kind)} SET group_membership='left',group_other_observed=0,title_compact_queued=0
              WHERE run_id=${runId} AND thread_id=${threadId} AND ${scopeOf(sql, kind)}
                AND title_naming!='legacy' AND group_membership IS NOT 'left' ${sql.literal(claimGuard)}
              RETURNING id,title_inflight_request_id IS NOT NULL AS dispatched`;
            if (!left) continue;
            leftAny = true;
            if (!left.dispatched) yield* clearUnsentTarget(sql, { id: left.id, kind });
          }
          return leftAny;
        }),
      () => false,
    );

  const abandonCompactWorkerTitle = (claim: WorkerTitleSyncClaim) =>
    database.mutate(
      claim.runId,
      (sql) =>
        Effect.gen(function* () {
          const row = yield* currentClaim(sql, claim);
          if (!row?.title_target_compact || row.title_inflight_request_id !== null) return false;
          const subject = yield* recordSubject(sql, claim.runId, claim);
          if (!subject) return false;
          const { binding } = subject;
          const full = fullTitleOf(subject);
          if (
            full === undefined ||
            (row.title_disposition === null && full === row.title_acknowledged)
          ) {
            yield* clearTarget(sql, binding);
            return false;
          }
          yield* targetTitleUnderNewRevision(sql, binding, "pending", full, {
            compactFollows: false,
          });
          return true;
        }),
      Boolean,
    );

  const restoreFullTitle = (
    sql: SqlClient.SqlClient,
    subject: Pick<TitleSubject, "run" | "blocks">,
    binding: TitleRecord,
  ) =>
    Effect.gen(function* () {
      const resolved =
        binding.kind === "binding"
          ? yield* bindingSubject(sql, subject.run, subject.blocks, binding)
          : { ...subject, binding };
      const desired = fullTitleOf(resolved);
      if (desired === undefined) return false;
      const kept = keptState(binding);
      const unchanged =
        binding.title_disposition === null && desired === binding.title_acknowledged;
      const followingTarget =
        binding.title_sync_state !== null &&
        !binding.title_target_compact &&
        desired === binding.title_target;
      let targeted = false;
      if (!followingTarget) {
        if (kept || !unchanged) {
          yield* targetTitleUnderNewRevision(sql, binding, kept ?? "pending", desired, {
            compactFollows: false,
          });
          targeted = true;
        } else yield* clearTarget(sql, binding);
      }
      yield* sql`UPDATE ${tableOf(sql, binding.kind)} SET title_naming=${compactMayBeOnThread(binding) ? "restored" : binding.title_naming},title_compact_queued=0 WHERE id=${binding.id}`;
      return targeted;
    });

  const restoreFullWorkerTitles = (runId: string) =>
    database.mutate(
      runId,
      (sql) =>
        Effect.gen(function* () {
          const [run] = yield* sql<TitleRun>`
            SELECT id,number,title,flow_revision_id,archived_at FROM runs WHERE id=${runId}`;
          if (!run || run.archived_at) return false;
          const flow = yield* readFlowRevision(sql, run.flow_revision_id);
          const subject = { run, blocks: flow.graph.blocks };
          let targeted = false;
          for (const kind of titleKinds) {
            const records =
              yield* sql<TitleRecord>`SELECT ${sql.literal(kind === "binding" ? titleBindingColumns : titleThreadColumns)}
              FROM ${tableOf(sql, kind)} WHERE run_id=${runId} AND ${scopeOf(sql, kind)}
                AND title_naming IN ('full','compact') AND group_membership IS NOT 'left' AND group_other_observed=0
                AND title_sync_state IS NOT 'retired'
                AND (title_naming='compact' OR title_target_compact=1 OR title_compact_queued=1)`;
            for (const binding of records)
              targeted = (yield* restoreFullTitle(sql, subject, binding)) || targeted;
          }
          return targeted;
        }),
      Boolean,
    );

  type DueRow = { id: string; kind: TitleKind; endpoint: string; environmentId: string };
  const dueWorkerTitleSyncs = (runId: string) =>
    database.transaction((sql) =>
      Effect.gen(function* () {
        const time = yield* now;
        const due = yield* Effect.forEach(
          titleKinds,
          (kind) =>
            sql<DueRow>`SELECT b.id,${kind} AS kind,accepted.endpoint,accepted.environment_id AS environmentId FROM ${tableOf(sql, kind)} b
          JOIN runs r ON r.id=b.run_id
          JOIN t3_authorization_contexts accepted ON accepted.id=r.context_id
          JOIN t3_connection live ON live.singleton=1
          WHERE (b.title_sync_state='pending' OR (b.title_sync_state='paused' AND b.title_blocked_context!=live.context_id))
          AND r.archived_at IS NULL AND ${aliasedScopeOf(sql, kind)}
          AND (b.title_not_before IS NULL OR b.title_not_before<=${time}) AND b.run_id=${runId} ORDER BY b.rowid`,
        );
        return due.flat();
      }),
    );

  const runsPendingWorkerTitleSync = () =>
    database.transaction((sql) =>
      Effect.gen(function* () {
        const time = yield* now;
        const pending = yield* Effect.forEach(
          titleKinds,
          (kind) =>
            sql<{
              id: string;
            }>`SELECT DISTINCT b.run_id AS id FROM ${tableOf(sql, kind)} b
          JOIN runs r ON r.id=b.run_id JOIN t3_connection live ON live.singleton=1
          WHERE (b.title_sync_state='pending' OR (b.title_sync_state='paused' AND b.title_blocked_context!=live.context_id))
          AND r.archived_at IS NULL AND ${aliasedScopeOf(sql, kind)}
          AND (b.title_not_before IS NULL OR b.title_not_before<=${time})`,
        );
        return [...new Set(pending.flat().map((row) => row.id))]
          .sort((left, right) => left.localeCompare(right))
          .map((id) => ({ id }));
      }),
    );

  const claimWorkerTitleSync = (
    runId: string,
    record: { readonly id: string; readonly kind: TitleKind },
    contextId: string,
  ) =>
    database.mutate(
      runId,
      (sql) =>
        Effect.gen(function* () {
          if (
            !(yield* guardsHold(sql, database.owner.token, runId, {
              owner: true,
              notArchived: true,
              liveEnvironment: true,
              liveContext: contextId,
            }))
          )
            return null;
          const droppedForMovedThread = yield* clearUnsentTarget(
            sql,
            record,
            "AND group_membership='left' AND title_naming!='legacy'",
          );
          if (droppedForMovedThread.length) return null;
          const claimed =
            yield* sql`UPDATE ${tableOf(sql, record.kind)} SET title_sync_state='inflight',title_inflight_revision=title_target_revision,title_inflight_request_id=NULL,title_attempt=title_attempt+1
              WHERE id=${record.id} AND ${scopeOf(sql, record.kind)}
              AND (title_sync_state='pending' OR (title_sync_state='paused' AND title_blocked_context!=${contextId}))
              AND (title_not_before IS NULL OR title_not_before<=${yield* now}) AND title_target IS NOT NULL AND title_request_id IS NOT NULL AND run_id=${runId} RETURNING id`;
          if (!claimed.length) return null;
          const [claim] = yield* sql<WorkerTitleSyncClaim>`
            SELECT ${record.kind} AS kind,b.id AS recordId,b.run_id AS runId,b.thread_id AS threadId,
              b.title_inflight_revision AS revision,b.title_target AS title,b.title_request_id AS requestId,
              b.title_target_compact AS compact,
              b.title_attempt AS attempt,b.title_last_dispatched_key AS lastDispatchedKey,c.id AS contextId,c.authorization_identity AS authorizationIdentity,
              c.endpoint,c.environment_id AS environmentId
             FROM ${tableOf(sql, record.kind)} b JOIN t3_authorization_contexts c ON c.id=${contextId}
             WHERE b.id=${record.id}`;
          if (!claim) throw Error("Missing claimed title record.");
          return claim;
        }),
      () => false,
    );

  function currentClaim(sql: SqlClient.SqlClient, claim: WorkerTitleSyncClaim) {
    return Effect.map(
      sql<ClaimState>`
      SELECT b.group_membership,b.group_assignment_sent,b.group_other_observed,b.title_naming,b.title_target_compact,b.title_compact_queued,b.title_inflight_request_id,b.title_attempt,b.title_target_revision,b.title_target,b.title_acknowledged,b.title_disposition FROM ${tableOf(sql, claim.kind)} b
       JOIN runs r ON r.id=b.run_id JOIN runner_owner o ON o.singleton=1
      WHERE b.id=${claim.recordId} AND b.title_sync_state='inflight' AND b.title_inflight_revision=${claim.revision}
       AND r.archived_at IS NULL AND o.token=${database.owner.token}`,
      ([row]) => row,
    );
  }

  const recordWorkerTitleSync = (
    claim: WorkerTitleSyncClaim,
    disposition:
      | "acknowledged"
      | "different-title"
      | "thread-not-found"
      | "unavailable"
      | "unclassified"
      | "capability-denied",
  ) =>
    database.mutate(
      claim.runId,
      (sql) =>
        Effect.gen(function* () {
          const row = yield* currentClaim(sql, claim);
          if (!row) return false;
          const dispatched = row.title_inflight_request_id === claim.requestId;
          if (!dispatched && supersededByAcknowledgedTitle(claim, row)) {
            return yield* finishRename(sql, claim, row, row.title_acknowledged, { replied: false });
          }
          if (
            disposition === "acknowledged" ||
            (disposition === "different-title" && claim.lastDispatchedKey === claim.requestId)
          ) {
            return yield* finishRename(
              sql,
              claim,
              row,
              disposition === "acknowledged" ? claim.title : null,
              { replied: true },
            );
          }
          if (disposition === "thread-not-found") {
            yield* sql`UPDATE ${tableOf(sql, claim.kind)} SET title_sync_state='retired',title_disposition='thread-not-found',title_target_compact=0,title_compact_queued=0,title_inflight_revision=NULL,title_inflight_request_id=NULL,title_target=NULL,title_target_revision=NULL,title_request_id=NULL,title_not_before=NULL WHERE id=${claim.recordId}`;
            return false;
          }
          const delay = Math.min(60_000, 1000 * 2 ** Math.min(row.title_attempt - 1, 6));
          const retryAt =
            row.title_target_revision === claim.revision && disposition !== "capability-denied"
              ? new Date(Date.parse(yield* now) + delay).toISOString()
              : null;
          const blocked = disposition === "capability-denied" ? claim.contextId : null;
          const state = disposition === "capability-denied" ? "paused" : "pending";
          yield* sql`UPDATE ${tableOf(sql, claim.kind)} SET title_sync_state=${state},title_last_dispatched_key=CASE WHEN ${Number(dispatched)} THEN ${claim.requestId} ELSE title_last_dispatched_key END,title_disposition=CASE WHEN ${Number(dispatched)} THEN ${disposition === "different-title" ? "unclassified" : disposition} ELSE title_disposition END,title_blocked_context=${blocked},title_inflight_revision=NULL,title_inflight_request_id=NULL,title_not_before=${retryAt} WHERE id=${claim.recordId}`;
          return state === "pending" && retryAt === null;
        }),
      () => false,
    );

  type GroupMember = {
    threadId: string;
    number: number;
    title: string;
    endpoint: string;
    environmentId: string;
    awaitingAssignment: number;
    dispatched: number;
  };

  const groupWriteHeld = (sql: SqlClient.SqlClient, runId: string, contextId: string) =>
    guardsHold(sql, database.owner.token, runId, {
      owner: true,
      notArchived: true,
      liveEnvironment: true,
      liveContext: contextId,
    });

  return {
    workerGroupMembers: (id: string) =>
      database.transaction((sql) =>
        Effect.gen(function* () {
          const workers =
            yield* sql<GroupMember>`SELECT b.thread_id AS threadId,r.number,r.title,c.endpoint,c.environment_id AS environmentId,
              (b.group_assignment_owed=1 AND b.group_membership IS NULL AND b.group_assignment_sent=0) AS awaitingAssignment,
              (b.group_membership IS NOT NULL OR b.group_assignment_sent=1) AS dispatched
           FROM run_thread_bindings b JOIN runs r ON r.id=b.run_id
           JOIN t3_authorization_contexts c ON c.id=r.context_id
           WHERE b.run_id=${id} AND b.role='worker' AND r.archived_at IS NULL`;
          const titleThreads =
            yield* sql<GroupMember>`SELECT g.thread_id AS threadId,r.number,r.title,c.endpoint,c.environment_id AS environmentId,
              (g.group_membership IS NULL AND g.group_assignment_sent=0) AS awaitingAssignment,
              (g.group_membership IS NOT NULL OR g.group_assignment_sent=1) AS dispatched
           FROM run_title_generations g JOIN runs r ON r.id=g.run_id
           JOIN t3_authorization_contexts c ON c.id=r.context_id
           WHERE g.run_id=${id} AND g.thread_id IS NOT NULL AND g.title_naming!='legacy' AND r.archived_at IS NULL`;
          return [...workers, ...titleThreads];
        }),
      ),
    groupWriteAuthority: (runId: string, contextId: string) =>
      database.transaction((sql) =>
        Effect.gen(function* () {
          if (!(yield* groupWriteHeld(sql, runId, contextId))) return undefined;
          const [authority] = yield* sql<{
            number: number;
            title: string;
            authorizationIdentity: string;
          }>`SELECT r.number,r.title,c.authorization_identity AS authorizationIdentity
            FROM runs r JOIN t3_authorization_contexts c ON c.id=${contextId} WHERE r.id=${runId}`;
          return authority;
        }),
      ),
    authorizeGroupWrite: (
      runId: string,
      threadId: string,
      contextId: string,
      claim: boolean,
      capable: Effect.Effect<boolean>,
    ) =>
      database.transaction((sql) =>
        Effect.gen(function* () {
          if (!(yield* groupWriteHeld(sql, runId, contextId))) return false;
          if (!(yield* capable)) return false;
          if (!claim) return true;
          let tracked = false;
          let claimed = false;
          for (const kind of titleKinds) {
            const records = yield* sql<{ id: string; claimable: number }>`
              SELECT id,(group_membership IS NULL AND group_assignment_sent=0) AS claimable
              FROM ${tableOf(sql, kind)} WHERE run_id=${runId} AND thread_id=${threadId}
                AND ${scopeOf(sql, kind)} AND title_naming!='legacy'`;
            for (const record of records) {
              tracked = true;
              if (!record.claimable) continue;
              yield* sql`UPDATE ${tableOf(sql, kind)} SET group_assignment_sent=1 WHERE id=${record.id}`;
              claimed = true;
            }
          }
          return !tracked || claimed;
        }),
      ),
    releaseGroupAssignment: (runId: string, threadId: string) =>
      database.transaction((sql) =>
        Effect.forEach(
          titleKinds,
          (kind) =>
            sql`UPDATE ${tableOf(sql, kind)} SET group_assignment_sent=0,group_other_observed=0 WHERE run_id=${runId}
              AND thread_id=${threadId} AND ${scopeOf(sql, kind)} AND group_membership IS NULL`,
          { discard: true },
        ),
      ),
    owedGroupSync: (runId: string) =>
      database.transaction((sql) =>
        Effect.map(
          sql<{ header: number; synced: number; restore: number }>`
            SELECT group_title_revision AS header,group_synced_title_revision AS synced,
              group_restore_revision AS restore FROM runs WHERE id=${runId} AND archived_at IS NULL`,
          ([row]) => ({
            header: row && row.header > row.synced ? row.header : undefined,
            restore: row?.restore ? row.restore : undefined,
          }),
        ),
      ),
    settleGroupSync: (runId: string, revision: number) =>
      database.transaction(
        (
          sql,
        ) => sql`UPDATE runs SET group_synced_title_revision=MAX(group_synced_title_revision,${revision})
          WHERE id=${runId}`,
      ),
    settleGroupRestoration: (runId: string, revision: number) =>
      database.transaction(
        (sql) =>
          sql`UPDATE runs SET group_restore_revision=0 WHERE id=${runId} AND group_restore_revision=${revision}`,
      ),
    markWorkerGroupAssigned,
    observeOtherWorkerGroup,
    leaveWorkerGroup,
    runsOwingGroupWork: () =>
      database.transaction((sql) =>
        Effect.gen(function* () {
          const owed = yield* sql<{ runId: string }>`SELECT id AS runId FROM runs
            WHERE archived_at IS NULL
              AND (group_title_revision>group_synced_title_revision OR group_restore_revision>0)`;
          const members = yield* Effect.forEach(
            titleKinds,
            (kind) => sql<{ runId: string }>`SELECT DISTINCT b.run_id AS runId
              FROM ${tableOf(sql, kind)} b JOIN runs r ON r.id=b.run_id
              WHERE ${aliasedScopeOf(sql, kind)} AND b.title_naming!='legacy'
                AND b.title_sync_state IS NOT 'retired' AND r.archived_at IS NULL
                AND ((b.title_naming='full' AND b.group_membership='assigned'
                    AND b.title_target_compact=0 AND b.title_compact_queued=0)
                  OR (b.group_membership IS NULL
                    AND (b.group_assignment_sent=1 OR ${sql.literal(kind === "thread" ? "1" : "b.group_assignment_owed=1")}))
                  OR b.group_other_observed=1)`,
          );
          return [...new Set([...owed, ...members.flat()].map((row) => row.runId))];
        }),
      ),
    compactWorkerTitleEligible: (runId: string, threadId: string) =>
      database.transaction((sql) =>
        Effect.map(compactCandidate(sql, runId, threadId), (subject) => subject !== undefined),
      ),
    requestCompactWorkerTitle,
    abandonCompactWorkerTitle,
    restoreFullWorkerTitles,
    dueWorkerTitleSyncs,
    runsPendingWorkerTitleSync,
    claimWorkerTitleSync,
    recordWorkerTitleSync,
    refuseWorkerTitleDispatch: (claim: WorkerTitleSyncClaim) =>
      database.transaction((sql) =>
        Effect.gen(function* () {
          const row = yield* currentClaim(sql, claim);
          if (
            !row ||
            (row.title_target_revision === claim.revision && row.title_attempt !== claim.attempt)
          )
            return;
          if (supersededByAcknowledgedTitle(claim, row)) {
            yield* finishRename(sql, claim, row, row.title_acknowledged, { replied: false });
            return;
          }
          yield* sql`UPDATE ${tableOf(sql, claim.kind)} SET title_inflight_request_id=NULL WHERE id=${claim.recordId}`;
        }),
      ),
    workerTitleGroupMembership: (claim: WorkerTitleSyncClaim) =>
      database.transaction((sql) =>
        Effect.map(
          sql<GroupMembershipState>`SELECT group_membership,group_assignment_sent,group_other_observed
            FROM ${tableOf(sql, claim.kind)} WHERE id=${claim.recordId}`,
          ([row]) => (row ? recordedGroupMembership(row) : null),
        ),
      ),
    workerGroupOtherObservedRevision: (runId: string, threadId: string) =>
      database.transaction((sql) =>
        Effect.map(
          Effect.forEach(
            titleKinds,
            (kind) => sql<{ revision: number }>`SELECT group_other_observed_revision AS revision
              FROM ${tableOf(sql, kind)} WHERE run_id=${runId} AND thread_id=${threadId}
                AND ${scopeOf(sql, kind)} AND title_naming!='legacy'`,
          ),
          (records) => records.flat().reduce((max, row) => Math.max(max, row.revision), 0),
        ),
      ),
    groupAssignmentUnconfirmed: (runId: string, threadId: string) =>
      database.transaction((sql) =>
        Effect.map(
          Effect.forEach(
            titleKinds,
            (kind) => sql<{ id: string }>`SELECT id FROM ${tableOf(sql, kind)}
              WHERE run_id=${runId} AND thread_id=${threadId} AND ${scopeOf(sql, kind)}
                AND title_naming!='legacy' AND group_membership IS NOT 'left'
                AND ((group_membership IS NULL AND group_assignment_sent=1) OR group_other_observed=1)`,
          ),
          (records) => records.some((rows) => rows.length > 0),
        ),
      ),
    authorizeWorkerTitleDispatch: (
      claim: WorkerTitleSyncClaim,
      checkedMembership: RecordedGroupMembership,
      capable: Effect.Effect<boolean>,
    ) =>
      database.transaction((sql) =>
        Effect.gen(function* () {
          if (checkedMembership === "left" || checkedMembership === "other-observed") return false;
          const row = yield* currentClaim(sql, claim);
          if (row?.title_target_revision !== claim.revision || row.title_attempt !== claim.attempt)
            return false;
          if (recordedGroupMembership(row) !== checkedMembership) return false;
          if (!(yield* capable)) return false;
          const dispatched =
            yield* sql`UPDATE ${tableOf(sql, claim.kind)} SET title_inflight_request_id=${claim.requestId},
              title_compact_sent=CASE WHEN ${claim.compact} THEN 1 ELSE title_compact_sent END
             WHERE id=${claim.recordId} AND EXISTS(SELECT 1 FROM t3_connection WHERE singleton=1 AND context_id=${claim.contextId})
             RETURNING id`;
          return dispatched.length > 0;
        }),
      ),
  };
}
