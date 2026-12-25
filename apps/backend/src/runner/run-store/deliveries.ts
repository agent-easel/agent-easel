import { randomUUID } from "node:crypto";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { RunRow } from "../runner-types.ts";
import { fingerprint } from "../../fingerprint.ts";
import { scopedThreadHref } from "../../thread-link.ts";
import { now } from "../../time.ts";
import { guardsHold } from "./guards.ts";
import type { Delivery, DeliveryRecord, Handoff } from "./records.ts";
import type { RunnerDatabase } from "./database.ts";
import { writeBlockState } from "./blocks.ts";
import type { DeliveryKind } from "./states.ts";
import { advanceGeneration, appendTimelineEvent } from "./steps.ts";
import { baselineWorkerTitle } from "./worker-titles.ts";

/** A send's worker turn holds its Block until an observation sees the turn's run. */
const UNOBSERVED_WORKER_HOLD = "Worker thread not observed yet.";
export const DELIVERY_AUTHORIZATION_REQUIRED = "Waiting for T3 Code authorization.";

/** What T3 answered for an acknowledged send; stored as given. */
type SendAcknowledgement = {
  readonly threadId: string;
  readonly runId: string;
  readonly status: string;
};

/** The worker thread T3 launched, or the one launch search matched; stored as given. */
type LaunchedWorker = SendAcknowledgement & {
  readonly projectId: string;
  readonly link: string | null;
};

/** A new pending delivery, recorded before any T3 call. */
export function createDelivery(
  sql: SqlClient.SqlClient,
  delivery: {
    readonly id: string;
    readonly runId: string;
    readonly blockId: string;
    readonly kind: DeliveryKind | "handoff";
    readonly cause: string;
    readonly target: object;
    readonly requestKey: string;
    readonly payload: object;
    readonly contextId: string;
    readonly retryScope: string | null;
    readonly recoveryNotBefore?: string | null;
  },
) {
  const body = JSON.stringify(delivery.payload);
  return sql`INSERT INTO operation_intents(id,run_id,block_id,kind,cause,target_json,request_key,payload_json,fingerprint,context_id,retry_scope,recovery_not_before)
    VALUES(${delivery.id},${delivery.runId},${delivery.blockId},${delivery.kind},${delivery.cause},${JSON.stringify(delivery.target)},${delivery.requestKey},${body},${fingerprint(body)},${delivery.contextId},${delivery.retryScope},${delivery.recoveryNotBefore ?? null})`;
}

/** Whether a Block still has a Handoff or delivery that is neither acknowledged nor cancelled. */
export function blockHasUnresolvedWork(sql: SqlClient.SqlClient, runId: string, blockId: string) {
  return Effect.map(
    sql`SELECT id FROM operation_intents WHERE run_id=${runId} AND block_id=${blockId} AND json_extract(target_json,'$.endingId') IS NULL AND state NOT IN ('acknowledged','cancelled')`,
    (rows) => rows.length > 0,
  );
}

/** A worker binding keeps the newest thread link T3 shows. */
export function refreshWorkerLink(
  sql: SqlClient.SqlClient,
  bindingId: string,
  link: string | null,
) {
  if (link === null) return Effect.void;
  return sql`UPDATE run_thread_bindings SET link=${link} WHERE id=${bindingId} AND link IS NOT ${link}`;
}

/** The stored record as a delivery, once its kind is a launch or a send. */
export function asDelivery(record: DeliveryRecord): Delivery | undefined {
  return record.kind === "launch" || record.kind === "send"
    ? { ...record, kind: record.kind }
    : undefined;
}

export function openRunDeliveries(database: RunnerDatabase) {
  const { owner, mutate } = database;

  /** The Runs a reconcile sweep drives: open ones, including a confirmed manual settlement in
   * progress, and automatically Settled ones still owing a delivery or a Wait forwarding. A
   * manually settled Run's closed gate ends its work, so it is never driven again. */
  const runsToReconcile = () =>
    database.transaction(
      (sql) =>
        sql<{
          id: string;
        }>`SELECT id FROM runs WHERE archived_at IS NULL AND (settled_at IS NULL OR (gate_open=1 AND (EXISTS(SELECT 1 FROM operation_intents i WHERE i.run_id=runs.id AND i.state IN ('pending','reserved','uncertain')) OR EXISTS(SELECT 1 FROM wait_arrivals w WHERE w.run_id=runs.id AND w.state='pending')))) ORDER BY started_at,id`,
    );

  const dispatchable = (run: Pick<RunRow, "id">) =>
    database.transaction(
      (sql) =>
        sql<
          Handoff | Delivery
        >`SELECT * FROM operation_intents i WHERE run_id=${run.id} AND state IN ('pending','reserved','uncertain') AND kind IN ('handoff','launch','send') AND (json_extract(i.target_json,'$.endingId') IS NOT NULL OR NOT EXISTS(SELECT 1 FROM run_attention a WHERE a.run_id=i.run_id AND a.block_id=i.block_id AND a.kind IN ('condition-integrity','join-integrity') AND a.settled_at IS NULL)) ORDER BY rowid`,
    );

  /** Notes a Handoff or delivery unresolved with `message`; a reserved delivery becomes
   * uncertain. No guard. Advances the generation and appends "operation unresolved" only when the
   * record changed. */
  function noteUnresolved(record: Handoff | Delivery, message: string) {
    return mutate(record.run_id, (sql) =>
      Effect.gen(function* () {
        const time = yield* now;
        const changed =
          yield* sql`UPDATE operation_intents SET state=CASE WHEN state='reserved' THEN 'uncertain' ELSE state END,problem=${message},reconciled_at=${time} WHERE id=${record.id} AND state NOT IN ('acknowledged','cancelled') AND (problem IS NOT ${message} OR state='reserved') RETURNING id`;
        if (!changed.length) return;
        yield* advanceGeneration(sql, record.run_id);
        yield* appendTimelineEvent(sql, {
          kind: "operation-unresolved",
          runId: record.run_id,
          blockId: record.block_id,
          intentId: record.id,
          observedAt: time,
        });
      }),
    );
  }

  function deferUnauthorizedDelivery(delivery: Delivery) {
    return mutate(
      delivery.run_id,
      (sql) =>
        Effect.gen(function* () {
          const time = yield* now;
          const [cutoff] = yield* sql<{
            problem: string;
          }>`SELECT CASE WHEN r.archived_at IS NOT NULL
              THEN 'cancelled-on-Archive' ELSE 'cancelled-on-Subflow-Finish' END AS problem
            FROM runs r WHERE r.id=${delivery.run_id} AND (r.archived_at IS NOT NULL OR EXISTS(
              SELECT 1 FROM run_blocks b JOIN subflow_invocations i ON i.id=b.invocation_id
              WHERE b.run_id=r.id AND b.block_id=${delivery.block_id} AND i.state<>'active'))`;
          const changed = cutoff
            ? yield* sql`UPDATE operation_intents
              SET state='cancelled',payload_json=NULL,reserved_by=NULL,reserved_at=NULL,problem=${cutoff.problem},reconciled_at=${time}
              WHERE id=${delivery.id} AND state='reserved' AND reserved_by=${owner.token} RETURNING id`
            : yield* sql`UPDATE operation_intents
              SET state='pending',reserved_by=NULL,reserved_at=NULL,problem=${DELIVERY_AUTHORIZATION_REQUIRED},reconciled_at=${time}
              WHERE id=${delivery.id} AND state='reserved' AND reserved_by=${owner.token} RETURNING id`;
          if (!changed.length) return false;
          if (cutoff)
            yield* appendTimelineEvent(sql, {
              kind: "operation-cancelled",
              runId: delivery.run_id,
              blockId: delivery.block_id,
              intentId: delivery.id,
              observedAt: time,
            });
          yield* advanceGeneration(sql, delivery.run_id);
          return true;
        }),
      Boolean,
    );
  }

  function reserveDelivery(
    runRow: RunRow,
    delivery: Delivery,
    contextId: string,
    retryScope: string | null,
    releaseGeneration?: number,
  ) {
    return mutate(runRow.id, (sql) =>
      Effect.gen(function* () {
        const held = yield* guardsHold(sql, owner.token, runRow.id, {
          owner: true,
          gateOpen: true,
          liveEnvironment: true,
          liveContext: contextId,
        });
        if (!held) return false;
        const changed =
          yield* sql`UPDATE operation_intents SET state='reserved',reserved_by=${owner.token},reserved_at=${yield* now},retry_scope=${delivery.state === "pending" ? retryScope : delivery.retry_scope},problem=NULL,recovery_attempt=${delivery.state === "pending" ? 0 : delivery.recovery_attempt},recovery_not_before=${delivery.state === "pending" ? null : delivery.recovery_not_before},
          compact_title_eligible=CASE WHEN kind='launch' AND state='pending' THEN 1 ELSE compact_title_eligible END
        WHERE id=${delivery.id} AND state=${delivery.state}
        AND (${releaseGeneration ?? null} IS NULL OR EXISTS(SELECT 1 FROM runs WHERE id=${runRow.id} AND generation=${releaseGeneration ?? null}))
        AND NOT EXISTS(SELECT 1 FROM run_blocks b JOIN subflow_invocations i ON i.id=b.invocation_id
          WHERE b.run_id=${runRow.id} AND b.block_id=${delivery.block_id} AND i.state<>'active')
        AND EXISTS(SELECT 1 FROM projects WHERE id=${runRow.project_id} AND workspace_root=${runRow.workspace_root} AND availability='available')
        AND (${delivery.cause.startsWith("recovery:") && delivery.state === "pending" ? 1 : 0}=0 OR EXISTS(
          SELECT 1 FROM report_recoveries rr JOIN run_executions e ON e.run_id=rr.run_id AND e.block_id=rr.block_id AND e.execution_id=rr.source_execution_id
          JOIN run_blocks b ON b.run_id=rr.run_id AND b.block_id=rr.block_id
          JOIN runs u ON u.id=rr.run_id
          WHERE rr.intent_id=${delivery.id}
            AND (
              (rr.kind='request-report' AND e.engine_status='completed' AND e.report_status IS NOT 'finished')
              OR (rr.kind='content-filter' AND e.engine_status='failed' AND rr.cancelled_at IS NULL
                AND u.settled_at IS NULL
                AND rr.activation_id=(SELECT id FROM run_activations a WHERE a.run_id=rr.run_id AND a.block_id=rr.block_id ORDER BY a.rowid DESC LIMIT 1)
                AND NOT EXISTS(SELECT 1 FROM runtime_reports rep WHERE rep.activation_id=rr.activation_id AND rep.status='finished'))
            )
            AND b.execution_id=e.execution_id AND b.pending_request_count=0))
        AND NOT EXISTS(SELECT 1 FROM operation_intents other WHERE other.run_id=${runRow.id}
          AND other.state='uncertain' AND other.kind='launch' AND operation_intents.kind='launch'
          AND json_extract(other.payload_json,'$.title')=json_extract(operation_intents.payload_json,'$.title'))
        AND NOT EXISTS(SELECT 1 FROM operation_intents WHERE run_id=${runRow.id} AND state='reserved' AND id!=${delivery.id}) RETURNING id`;
        if (changed.length) yield* advanceGeneration(sql, runRow.id);
        return changed.length > 0;
      }),
    );
  }

  /** Acknowledges a reserved send with T3's reference. Guard: this backend reserved it. Records
   * the turn's work period, holds the Block working until the turn is observed, advances the
   * generation and appends "send acknowledged". */
  function acknowledgeSend(runRow: RunRow, delivery: Delivery, reference: SendAcknowledgement) {
    return mutate(runRow.id, (sql) =>
      Effect.gen(function* () {
        const [reserved] = yield* sql<{
          id: string;
        }>`SELECT id FROM operation_intents WHERE id=${delivery.id} AND state='reserved' AND reserved_by=${owner.token}`;
        if (!reserved) return;
        const time = yield* now;
        yield* sql`UPDATE operation_intents SET state='acknowledged',result_json=${JSON.stringify(reference)},payload_json=NULL,problem=NULL,reconciled_at=${time} WHERE id=${delivery.id}`;
        yield* sql`INSERT INTO run_executions(run_id,block_id,thread_id,execution_id,engine_status,binding_id,activation_id) VALUES(${runRow.id},${delivery.block_id},${reference.threadId},${reference.runId},${reference.status},COALESCE((SELECT binding_id FROM coordinator_question_replies WHERE intent_id=${delivery.id}),(SELECT id FROM run_thread_bindings WHERE run_id=${runRow.id} AND thread_id=${reference.threadId})),COALESCE((SELECT activation_id FROM coordinator_question_replies WHERE intent_id=${delivery.id}),(SELECT id FROM run_activations WHERE run_id=${runRow.id} AND block_id=${delivery.block_id} ORDER BY rowid DESC LIMIT 1))) ON CONFLICT DO NOTHING`;
        // A Continuation's prompt runs on another Block's worker, which shows the work; the
        // Continuation shows that its prompt is sent.
        const [prompt] = yield* sql<{
          incoming_intent_id: string;
        }>`SELECT incoming_intent_id FROM continuation_visits WHERE run_id=${runRow.id} AND block_id=${delivery.block_id} AND kind='prompt'`;
        yield* writeBlockState(
          sql,
          { runId: runRow.id, blockId: delivery.block_id },
          prompt ? "sent" : "working",
          {
            execution_id: reference.runId,
            engine_status: reference.status,
            worker_finished: 0,
            report_status: null,
            problem: prompt ? null : UNOBSERVED_WORKER_HOLD,
            freshness: "unknown",
          },
        );
        yield* advanceGeneration(sql, runRow.id);
        yield* appendTimelineEvent(sql, {
          kind:
            prompt?.incoming_intent_id === delivery.id
              ? "continuation-prompt-sent"
              : "send-acknowledged",
          runId: runRow.id,
          blockId: delivery.block_id,
          executionId: reference.runId,
          intentId: delivery.id,
          engineStatus: reference.status,
          observedAt: time,
        });
      }),
    );
  }

  function bindLaunchedWorker(
    runRow: RunRow,
    delivery: Delivery,
    reference: LaunchedWorker,
    groupsSupported: boolean,
  ) {
    return mutate(runRow.id, (sql) =>
      Effect.gen(function* () {
        if (!reference.threadId || !reference.runId || reference.projectId !== runRow.t3_project_id)
          return yield* Effect.fail(Error("Invalid launch reference; outcome is uncertain"));
        const held = yield* guardsHold(sql, owner.token, runRow.id, {
          owner: true,
          notArchived: true,
          liveEnvironment: true,
        });
        if (!held) return;
        const [reserved] = yield* sql<{
          payload_json: string;
          compact_title_eligible: number;
        }>`SELECT payload_json,compact_title_eligible FROM operation_intents WHERE id=${delivery.id} AND state IN ('reserved','uncertain') AND payload_json IS NOT NULL`;
        if (!reserved) return;
        const launchTitle = (JSON.parse(reserved.payload_json) as { title?: unknown }).title;
        if (typeof launchTitle !== "string" || !launchTitle)
          return yield* Effect.fail(Error("Invalid launch reference; outcome is uncertain"));
        const time = yield* now;
        const bindingId = randomUUID();
        const link = scopedThreadHref(runRow.environment_id, reference.threadId);
        const naming = reserved.compact_title_eligible ? "full" : "legacy";
        const assignmentOwed = Number(naming === "full" && groupsSupported);
        yield* sql`INSERT INTO run_thread_bindings(id,run_id,block_id,environment_id,thread_id,role,link,title_naming,group_assignment_owed) VALUES(${bindingId},${runRow.id},${delivery.block_id},${runRow.environment_id},${reference.threadId},'worker',${link},${naming},${assignmentOwed}) ON CONFLICT DO NOTHING`;
        const [binding] = yield* sql<{
          id: string;
        }>`SELECT id FROM run_thread_bindings WHERE run_id=${runRow.id} AND thread_id=${reference.threadId}`;
        const [activation] = yield* sql<{
          id: string;
        }>`SELECT id FROM run_activations WHERE run_id=${runRow.id} AND block_id=${delivery.block_id} ORDER BY rowid DESC LIMIT 1`;
        if (!binding || !activation)
          return yield* Effect.fail(Error("Worker binding is incomplete"));
        yield* baselineWorkerTitle(sql, runRow.id, binding.id, launchTitle);
        yield* sql`INSERT INTO run_executions(run_id,block_id,thread_id,execution_id,binding_id,activation_id,engine_status) VALUES(${runRow.id},${delivery.block_id},${reference.threadId},${reference.runId},${binding.id},${activation.id},${reference.status}) ON CONFLICT DO NOTHING`;
        yield* writeBlockState(
          sql,
          { runId: runRow.id, blockId: delivery.block_id, threadless: true },
          "working",
          {
            thread_id: reference.threadId,
            execution_id: sql`COALESCE(execution_id,${reference.runId})`,
            link,
            engine_status: reference.status,
            problem: null,
          },
        );
        yield* sql`UPDATE operation_intents SET state='acknowledged',result_json=${JSON.stringify(reference)},payload_json=NULL,problem=NULL,reconciled_at=${time} WHERE id=${delivery.id} AND state IN ('reserved','uncertain')`;
        yield* advanceGeneration(sql, runRow.id);
        yield* appendTimelineEvent(sql, {
          kind: "launch-acknowledged",
          runId: runRow.id,
          blockId: delivery.block_id,
          executionId: reference.runId,
          intentId: delivery.id,
          engineStatus: reference.status,
          observedAt: time,
        });
        return binding.id === bindingId;
      }),
    );
  }

  function failLaunch(
    runRow: RunRow,
    delivery: Delivery,
    problem: { readonly block: string; readonly worktree: string },
  ) {
    return mutate(runRow.id, (sql) =>
      Effect.gen(function* () {
        const held = yield* guardsHold(sql, owner.token, runRow.id, {
          owner: true,
          notArchived: true,
          liveEnvironment: true,
        });
        if (!held) return;
        const time = yield* now;
        const cancelled =
          yield* sql`UPDATE operation_intents SET state='cancelled',payload_json=NULL,problem=${problem.block},reconciled_at=${time} WHERE id=${delivery.id} AND state IN ('pending','reserved','uncertain') RETURNING id`;
        if (!cancelled.length) return;
        yield* writeBlockState(
          sql,
          { runId: runRow.id, blockId: delivery.block_id, threadless: true },
          "error",
          { problem: problem.block },
        );
        const failed =
          yield* sql`UPDATE run_workspaces SET state='failed' WHERE run_id=${runRow.id} AND creator_block_id=${delivery.block_id} AND state='preparing' RETURNING run_id`;
        if (failed.length) {
          const waiting = yield* sql<{
            block_id: string;
          }>`UPDATE operation_intents SET state='cancelled',payload_json=NULL,problem=${problem.worktree},reconciled_at=${time}
            WHERE run_id=${runRow.id} AND kind='handoff' AND state='pending' AND json_extract(target_json,'$.flowInput')=1 RETURNING block_id`;
          for (const blockId of [
            ...runRow.definitions.flow.graph.flowInput.targetBlockIds,
            ...waiting.map((row) => row.block_id),
          ])
            if (blockId !== delivery.block_id)
              yield* writeBlockState(
                sql,
                { runId: runRow.id, blockId, threadless: true },
                "error",
                {
                  problem: `${problem.worktree} This worker was not launched.`,
                },
              );
        }
        yield* advanceGeneration(sql, runRow.id);
      }),
    );
  }

  /** A launch note: one statement on the launch, then the generation advances whether or not the
   * statement changed it. No guard. */
  function noteLaunch(
    launch: Delivery,
    statement: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, unknown>,
  ) {
    return mutate(launch.run_id, (sql) =>
      Effect.gen(function* () {
        yield* statement(sql);
        yield* advanceGeneration(sql, launch.run_id);
      }),
    );
  }

  /** A launch whose reply was lost becomes uncertain: it is only searched for from now on. */
  const noteLaunchUncertain = (launch: Delivery, problem: string) =>
    noteLaunch(launch, (sql) =>
      Effect.flatMap(
        now,
        (time) =>
          sql`UPDATE operation_intents SET state='uncertain',problem=${problem},reconciled_at=${time} WHERE id=${launch.id} AND state IN ('reserved','uncertain')`,
      ),
    );

  /** A launch search that found no single match is searched again from `notBefore`; a reserved
   * launch becomes uncertain. */
  const retryLaunchSearchLater = (
    launch: Delivery,
    problem: string,
    time: string,
    notBefore: string,
  ) =>
    noteLaunch(
      launch,
      (sql) =>
        sql`UPDATE operation_intents SET recovery_attempt=recovery_attempt+1,recovery_not_before=${notBefore},state=CASE WHEN state='reserved' THEN 'uncertain' ELSE state END,problem=${problem},reconciled_at=${time} WHERE id=${launch.id} AND state IN ('reserved','uncertain')`,
    );

  /** A pending launch whose images could not be uploaded stays pending until `notBefore`. */
  const retryImageUploadLater = (
    launch: Delivery,
    problem: string,
    time: string,
    notBefore: string,
  ) =>
    noteLaunch(
      launch,
      (sql) =>
        sql`UPDATE operation_intents SET recovery_attempt=recovery_attempt+1,recovery_not_before=${notBefore},problem=${problem},reconciled_at=${time} WHERE id=${launch.id} AND state='pending'`,
    );

  return {
    runsToReconcile,
    dispatchable,
    noteUnresolved,
    deferUnauthorizedDelivery,
    launchTitleHeld: (runId: string, title: string) =>
      database.transaction((sql) =>
        Effect.map(
          sql`SELECT 1 FROM operation_intents WHERE run_id=${runId} AND kind='launch'
          AND state='uncertain' AND json_extract(payload_json,'$.title')=${title} LIMIT 1`,
          (rows) => rows.length > 0,
        ),
      ),
    reserveDelivery,
    acknowledgeSend,
    bindLaunchedWorker,
    failLaunch,
    noteLaunchUncertain,
    retryLaunchSearchLater,
    retryImageUploadLater,
  };
}
