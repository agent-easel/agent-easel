import { readCoordinationActions } from "./run-coordination-actions.ts";
import { readRootWork } from "./run-root-history.ts";
import { readRunImages } from "../../run-images.ts";
import { readTitleGenerations } from "./title-generations.ts";
import { coordinationRead } from "./runner-coordination.ts";
import { readRunCoordinator } from "./run-coordinator.ts";
import { currentFlowRevisionNumber } from "../../flow-revisions.ts";
import { readWorkerRepositories } from "./worker-repositories.ts";
import { readRunOrigins } from "./run-origins.ts";
import { recoveryRows } from "./recovery-read.ts";
import { waitArrival, type WaitArrivalRow } from "./waits.ts";
import { workerProvenance } from "./handoffs.ts";
import { readConditionSummaries } from "./conditions.ts";
import { readJoinSummaries } from "./join-evidence.ts";
import { readSubflowSummaries } from "./invocation-reads.ts";
import { runBlock } from "./run-block-view.ts";
import { readRunResult } from "./endings.ts";
import {
  CONDITION_OTHERWISE_ID,
  CONDITION_TIMELINE_ARRIVALS,
  JOIN_TIMELINE_ROUNDS,
  type Result,
  type RunAttention,
  type RunDetail,
  type RunWorkspaceDetail,
  type TaskSummary,
} from "@agent-easel/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { failure } from "../../result.ts";
import { readRunDefinitions } from "./run-definitions.ts";
import { readRunWorkspace } from "./workspace-read.ts";
import { WORKTREE_REJECTED } from "../run-workspace.ts";
import { attentionRows, detailStatusSummary } from "./runner-attention.ts";
import { currentProgress } from "./current-report.ts";
import type { DeliveryRecord, ResultRecord } from "./records.ts";
import type { RunnerDatabase } from "./database.ts";
import { runLifecycle } from "./lifecycle.ts";
import { readRunSettlement } from "./manual-settlement.ts";
import type {
  BlockRow,
  ExecutionRow,
  HumanRow,
  RunRow,
  TaskRow,
  TaskRunRow,
} from "../runner-types.ts";

type RunEventRow = {
  sequence: number;
  /** Set only for `condition-selected`, from its arrival. */
  arrival_number: number | null;
  output_id: string | null;
  join_round: number | null;
  join_flow_id: string | null;
  join_template: string | null;
  kind: string;
  observed_at: string;
  block_id: string | null;
  execution_id: string | null;
  cause_id: string | null;
  source_at: string | null;
  engine_status: string | null;
};

const unresolved = ["pending", "reserved", "uncertain"];

/** The Run workspace. A preparing worktree carries its creator launch's unresolved problem, if any. */
function runWorkspace(sql: SqlClient.SqlClient, runId: string, intents: readonly DeliveryRecord[]) {
  return Effect.gen(function* () {
    const workspace = yield* readRunWorkspace(sql, runId);
    if (workspace.mode === "checkout") return workspace satisfies RunWorkspaceDetail;
    const creatorLaunch = intents.find(
      (intent) =>
        intent.kind === "launch" &&
        intent.block_id === workspace.creatorBlockId &&
        unresolved.includes(intent.state),
    );
    const problem =
      workspace.state === "failed"
        ? `${WORKTREE_REJECTED} No worker was launched into it.`
        : workspace.state === "preparing"
          ? (creatorLaunch?.problem ?? null)
          : null;
    const detail: RunWorkspaceDetail = {
      mode: "worktree",
      baseRef: workspace.baseRef,
      ...(workspace.creatorPlacementPath
        ? {
            creatorBlockId: workspace.creatorBlockId,
            creatorPlacementPath: workspace.creatorPlacementPath,
          }
        : {}),
      state: workspace.state,
      path: workspace.state === "bound" ? workspace.worktreePath : null,
      branch: workspace.state === "bound" ? workspace.branch : null,
      problem,
    };
    return detail;
  });
}

function runReport(report: ResultRecord): RunDetail["reports"][number] {
  return {
    id: report.id,
    ...(report.activation_id
      ? { activationId: report.activation_id, resultMessage: report.result_message }
      : {}),
    blockId: report.block_id,
    executionId: report.execution_id,
    fingerprint: report.fingerprint,
    status: report.status,
    exitId: report.exit_id,
    recipients: JSON.parse(report.recipients_json) as string[],
    acceptedAt: report.accepted_at,
    ...(report.status === "finished"
      ? { completionEligibleAt: report.completion_eligible_at }
      : {}),
  };
}

function runExecution(execution: ExecutionRow): RunDetail["executions"][number] {
  return {
    bindingId: execution.binding_id,
    activationId: execution.activation_id,
    blockId: execution.block_id,
    executionId: execution.execution_id,
    engineStatus: execution.engine_status,
    reportStatus: execution.report_status ?? (execution.working_reported ? "working" : null),
    problem: execution.problem,
    observedAt: execution.observed_at,
    observedStartedAt: execution.first_work_at,
    observedEndedAt: execution.end_work_at,
  };
}

function humanOccurrence(
  occurrence: HumanRow & { chat_confirmation_until: string | null },
): RunDetail["humanOccurrences"][number] {
  return {
    id: occurrence.id,
    blockId: occurrence.block_id,
    incomingIntentId: occurrence.incoming_intent_id,
    state: occurrence.state,
    context: occurrence.pending_context,
    appearedAt: occurrence.appeared_at,
    settledAt: occurrence.settled_at,
    exitId: occurrence.exit_id,
    chatConfirmationUntil:
      occurrence.state === "pending" ? occurrence.chat_confirmation_until : null,
  };
}

/** A delivery as Run detail reads it, with its bound worker's thread for the public origin. */
type IntentRow = DeliveryRecord & {
  origin_thread_id: string | null;
  target_ending_id: string | null;
  subflow_ending_id: string | null;
  subflow_ending_name: string | null;
};

function runIntent(intent: IntentRow): RunDetail["intents"][number] {
  return {
    id: intent.id,
    kind: intent.kind,
    blockId: intent.block_id,
    targetEndingId: intent.target_ending_id,
    ...(intent.subflow_invocation_id
      ? {
          subflowReturn: {
            invocationId: intent.subflow_invocation_id,
            endingId: intent.subflow_ending_id!,
            endingName: intent.subflow_ending_name!,
          },
        }
      : {}),
    reportId: intent.report_id,
    occurrenceId: intent.occurrence_id,
    sourceBlockId: intent.source_block_id,
    exitId: intent.exit_id,
    waitArrivalId: intent.wait_arrival_id,
    conditionArrivalId: intent.condition_arrival_id,
    origin: workerProvenance(intent),
    payloadRetained: intent.payload_json !== null,
    reference: intent.result_json
      ? (JSON.parse(intent.result_json) as RunDetail["intents"][number]["reference"])
      : null,
    state: intent.state,
    requestKey: intent.request_key,
    fingerprint: intent.fingerprint,
    contextId: intent.context_id,
    reservedAt: intent.reserved_at,
    problem: intent.problem,
  };
}

function runEvent(event: RunEventRow): RunDetail["events"][number] {
  return {
    sequence: event.sequence,
    kind: event.kind,
    observedAt: event.observed_at,
    sourceAt: event.source_at,
    engineStatus: event.engine_status,
    executionId: event.execution_id,
    causeId: event.cause_id,
    blockId: event.block_id,
    ...(event.arrival_number === null || event.output_id === null
      ? {}
      : { condition: { arrivalNumber: event.arrival_number, outputId: event.output_id } }),
    ...(event.join_round === null
      ? {}
      : {
          join: {
            round: event.join_round,
            ...(event.join_flow_id && event.join_template
              ? { scope: { flowId: event.join_flow_id, templateBlockId: event.join_template } }
              : {}),
          },
        }),
  };
}

function runEntry(row: TaskRunRow): TaskSummary["runs"][number] {
  return {
    id: row.id,
    lifecycle: runLifecycle(row),
    flowId: row.flow_id,
    flowName: row.flow_name,
    input: row.input,
    startedAt: row.started_at,
  };
}
function buildTaskSummary(
  task: TaskRow,
  runs: readonly TaskRunRow[],
  activeRunId: string | null,
): TaskSummary {
  const entries = runs.map((runRow) => runEntry(runRow));
  const latest = entries[0];
  return {
    id: task.id,
    title: task.title,
    projectId: task.project_id,
    createdAt: task.created_at,
    activeRunId,
    latestRun: latest
      ? {
          id: latest.id,
          lifecycle: latest.lifecycle,
          flowId: latest.flowId,
          flowName: latest.flowName,
          startedAt: latest.startedAt,
        }
      : null,
    runs: entries,
  };
}
function taskSummary(sql: SqlClient.SqlClient, task: TaskRow) {
  return Effect.gen(function* () {
    const runs =
      yield* sql<TaskRunRow>`SELECT r.id,r.input,r.started_at,r.settled_at,r.archived_at,f.flow_id,f.name AS flow_name FROM runs r JOIN flow_revisions f ON f.id=r.flow_revision_id WHERE r.task_id=${task.id} ORDER BY r.started_at DESC,r.id`;
    const [activeRun] = yield* sql<{
      id: string;
    }>`SELECT id FROM runs WHERE task_id=${task.id} AND archived_at IS NULL AND settled_at IS NULL`;
    return buildTaskSummary(task, runs, activeRun?.id ?? null);
  });
}

export function openRunQueries(database: RunnerDatabase) {
  const { run, transaction } = database;
  function getRun(
    id: string,
    focusInvocationId?: string,
  ): Effect.Effect<Result<RunDetail>, unknown> {
    // One read transaction gives UI a coherent frontier of the local state.
    return transaction((sql) =>
      Effect.gen(function* () {
        const [saved] = yield* sql<
          Omit<RunRow, "definitions"> & { prompt_segments_json: string }
        >`SELECT r.*,t.project_id,t.title AS task_title FROM runs r JOIN tasks t ON t.id=r.task_id WHERE r.id=${id}`;
        if (!saved) return failure("not_found", "This Run does not exist.");
        const runRow: RunRow = { ...saved, definitions: yield* readRunDefinitions(sql, saved) };
        const lifecycle = runLifecycle(runRow);
        const subflows = runRow.definitions.subflows?.length
          ? yield* readSubflowSummaries(sql, id)
          : undefined;
        const selected =
          subflows?.flatMap((placement) =>
            placement.defaultInvocation ? [placement.defaultInvocation.id] : [],
          ) ?? [];
        const visible = focusInvocationId ? [...selected, focusInvocationId] : selected;
        const included = visible.length
          ? sql`OR b.invocation_id IN ${sql.in(visible)} AND b.template_block_id IS NOT NULL`
          : sql``;
        const rootBlock = sql`EXISTS(SELECT 1 FROM flow_revision_blocks f WHERE f.flow_revision_id=${saved.flow_revision_id} AND f.block_id=b.block_id)`;
        const visibleBlock = sql`(${rootBlock} ${included})`;
        const statusBlocks = yield* sql<BlockRow & { visible: 0 | 1 }>`
          SELECT b.*, ${visibleBlock} AS visible FROM run_blocks b
          WHERE b.run_id=${id} AND (${visibleBlock}
            OR ${Number(lifecycle === "active")} AND b.invocation_id IS NOT NULL AND b.template_block_id IS NOT NULL
              AND b.state IN ('working', 'sent'))
          ORDER BY b.rowid`;
        const blocks = statusBlocks.filter((block) => block.visible === 1);
        const intents =
          yield* sql<IntentRow>`SELECT i.*,t.thread_id AS origin_thread_id,json_extract(i.target_json,'$.endingId') AS target_ending_id,s.ending_id AS subflow_ending_id,s.ending_name AS subflow_ending_name FROM operation_intents i LEFT JOIN run_thread_bindings t ON t.id=i.binding_id LEFT JOIN subflow_results s ON s.invocation_id=i.subflow_invocation_id WHERE i.run_id=${id} ORDER BY i.rowid`;
        // A Condition's selections grow with every arrival, so a Run read keeps only its latest
        // ones; the bounded evidence page reaches the rest.
        const events =
          yield* sql<RunEventRow>`WITH ranked_joins AS (SELECT sequence, ROW_NUMBER() OVER (PARTITION BY block_id ORDER BY sequence DESC) AS rank FROM run_events WHERE run_id=${id} AND kind IN ('join-round-forwarded','join-round-cancelled'))
          SELECT e.*,c.arrival_number,CASE WHEN c.id IS NULL THEN NULL ELSE COALESCE(c.rule_id,${CONDITION_OTHERWISE_ID}) END AS output_id,COALESCE(jr.number,jc.round_number) AS join_round, v.flow_id AS join_flow_id, b.template_block_id AS join_template
          FROM run_events e LEFT JOIN condition_arrivals c ON e.kind='condition-selected' AND c.id=e.cause_id
          LEFT JOIN join_rounds jr ON e.kind='join-round-forwarded' AND jr.id=e.cause_id
          LEFT JOIN join_cancellations jc ON e.kind='join-round-cancelled' AND jc.id=e.cause_id
          LEFT JOIN run_blocks b ON e.kind IN ('join-round-forwarded','join-round-cancelled') AND b.run_id=e.run_id AND b.block_id=e.block_id
          LEFT JOIN subflow_invocations v ON v.id=b.invocation_id
          WHERE e.run_id=${id} AND (e.kind<>'condition-selected' OR c.arrival_number>(SELECT k.arrivals FROM condition_counters k WHERE k.run_id=c.run_id AND k.block_id=c.block_id)-${CONDITION_TIMELINE_ARRIVALS})
          AND (e.kind NOT IN ('join-round-forwarded','join-round-cancelled') OR e.sequence IN (SELECT sequence FROM ranked_joins WHERE rank<=${JOIN_TIMELINE_ROUNDS}))
          ORDER BY e.sequence`;
        const reports =
          yield* sql<ResultRecord>`SELECT * FROM runtime_reports WHERE run_id=${id} ORDER BY rowid`;
        const executions = yield* sql<ExecutionRow>`SELECT x.*,
          EXISTS(SELECT 1 FROM working_reports w WHERE w.run_id=x.run_id AND w.block_id=x.block_id AND w.execution_id=x.execution_id) AS working_reported,
          (SELECT MIN(e.observed_at) FROM run_events e WHERE e.run_id=x.run_id AND e.block_id=x.block_id AND e.execution_id=x.execution_id AND (e.binding_id=x.binding_id OR (e.binding_id IS NULL AND x.thread_id=(SELECT b.thread_id FROM run_blocks b WHERE b.run_id=x.run_id AND b.block_id=x.block_id))) AND e.engine_status IN ('preparing','starting','running','waiting')) AS first_work_at,
          (SELECT MIN(e.observed_at) FROM run_events e WHERE e.run_id=x.run_id AND e.block_id=x.block_id AND e.execution_id=x.execution_id AND (e.binding_id=x.binding_id OR (e.binding_id IS NULL AND x.thread_id=(SELECT b.thread_id FROM run_blocks b WHERE b.run_id=x.run_id AND b.block_id=x.block_id))) AND e.engine_status IN ('completed','failed','cancelled','interrupted','rolled_back')) AS end_work_at
          FROM run_executions x WHERE run_id=${id} ORDER BY rowid`;
        const humans = yield* sql<HumanRow & { chat_confirmation_until: string | null }>`SELECT h.*,
          (SELECT MAX(p.expires_at) FROM chat_proposals p WHERE p.operation='human-answer'
            AND p.state IN ('presented','accepting')
            AND json_extract(p.parameters_json,'$.occurrenceId')=h.id) AS chat_confirmation_until
          FROM human_occurrences h WHERE h.run_id=${id} ORDER BY h.rowid`;
        const waits = yield* sql<
          WaitArrivalRow & { origin_thread_id: string | null }
        >`SELECT w.*,t.thread_id AS origin_thread_id FROM wait_arrivals w LEFT JOIN run_thread_bindings t ON t.id=w.binding_id WHERE w.run_id=${id} ORDER BY w.rowid`;
        const continuationVisits = yield* sql<{
          id: string;
          block_id: string;
          incoming_intent_id: string;
          kind: RunDetail["continuationVisits"][number]["kind"];
          source_block_id: string | null;
          binding_id: string | null;
          activation_id: string | null;
          state: RunDetail["continuationVisits"][number]["state"];
          arrived_at: string;
          forwarded_at: string | null;
        }>`SELECT * FROM continuation_visits WHERE run_id=${id} ORDER BY rowid`;
        const attention = yield* attentionRows(sql, id);
        const working = new Map((yield* currentProgress(sql, id)).map((row) => [row.blockId, row]));
        const { definitions } = runRow;
        const result = {
          ok: true as const,
          value: {
            id: runRow.id,
            origin: (yield* readRunOrigins(sql, id)).get(id) ?? null,
            number: runRow.number,
            title: runRow.title,
            titleProvenance: runRow.title_provenance,
            titleGeneration: (yield* readTitleGenerations(sql, [id])).get(id) ?? null,
            task: { id: runRow.task_id, title: runRow.task_title, projectId: runRow.project_id },
            input: runRow.input,
            segments: JSON.parse(saved.prompt_segments_json) as RunDetail["segments"],
            images: yield* readRunImages(sql, id),
            flowId: definitions.flow.id,
            flowName: definitions.flow.name,
            definitions,
            ...(subflows ? { subflows } : {}),
            currentFlowRevision:
              (yield* currentFlowRevisionNumber(sql, definitions.flow.id)) ?? null,
            workspace: yield* runWorkspace(sql, id, intents),
            repositories: (yield* readWorkerRepositories(sql, id)).map(
              ({ runId: _runId, ...worker }) => worker,
            ),
            runCoordinator: yield* readRunCoordinator(sql, id),
            coordinationActions: yield* readCoordinationActions(sql, runRow),
            rootWork: yield* readRootWork(sql, id),
            ...(yield* coordinationRead(sql, id)),
            startedAt: runRow.started_at,
            lifecycle,
            gateOpen: !!runRow.gate_open,
            result: yield* readRunResult(sql, id),
            settlement: yield* readRunSettlement(sql, runRow),
            generation: runRow.generation,
            blocks: blocks.map((block) =>
              runBlock(block, intents, working.get(block.block_id), lifecycle === "active"),
            ),
            reports: reports.map(runReport),
            executions: executions.map(runExecution),
            humanOccurrences: humans.map(humanOccurrence),
            waitArrivals: waits.map(waitArrival),
            conditions: yield* readConditionSummaries(
              sql,
              id,
              new Set(blocks.map((block) => block.block_id)),
            ),
            joins: yield* readJoinSummaries(sql, runRow, blocks),
            continuationVisits: continuationVisits.map((visit) => ({
              id: visit.id,
              blockId: visit.block_id,
              incomingIntentId: visit.incoming_intent_id,
              kind: visit.kind,
              sourceBlockId: visit.source_block_id,
              bindingId: visit.binding_id,
              activationId: visit.activation_id,
              state: visit.state,
              arrivedAt: visit.arrived_at,
              forwardedAt: visit.forwarded_at,
            })),
            recoveries: yield* recoveryRows(sql, id),
            attention,
            intents: intents.map(runIntent),
            events: events.map(runEvent),
          },
        } satisfies Result<RunDetail>;
        return {
          ...result,
          value: {
            ...result.value,
            statusSummary: detailStatusSummary(result.value, statusBlocks, working),
          },
        };
      }),
    );
  }
  function listTasks(projectId: string): Effect.Effect<Result<readonly TaskSummary[]>, unknown> {
    return run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const tasks =
          yield* sql<TaskRow>`SELECT id,title,project_id,created_at FROM tasks WHERE project_id=${projectId} ORDER BY created_at DESC,id`;
        const summaries: TaskSummary[] = [];
        for (const task of tasks) summaries.push(yield* taskSummary(sql, task));
        return { ok: true as const, value: summaries };
      }),
    );
  }
  function renameTask(id: string, title: string): Effect.Effect<Result<TaskSummary>, unknown> {
    return run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        let [task] =
          yield* sql<TaskRow>`SELECT id,title,project_id,created_at FROM tasks WHERE id=${id}`;
        if (!task) return failure("not_found", "This Task does not exist.");
        const renamed = task.title !== title;
        if (renamed) {
          yield* sql`UPDATE tasks SET title=${title} WHERE id=${id}`;
          task = { ...task, title };
        }
        const summary = yield* taskSummary(sql, task);
        // Each of the Task's Runs shows its title.
        if (renamed) for (const entry of summary.runs) database.changes.runChanged(entry.id);
        return { ok: true as const, value: summary };
      }),
    );
  }
  return {
    getRun,
    listAttention: (): Effect.Effect<Result<readonly RunAttention[]>, unknown> => {
      return run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return { ok: true as const, value: yield* attentionRows(sql) };
        }),
      );
    },
    listTasks,
    renameTask,
  };
}
