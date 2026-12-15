import type { Result } from "@agent-easel/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { failure } from "../../result.ts";
import { newId } from "../../ids.ts";
import { now } from "../../time.ts";
import { guardsHold } from "./guards.ts";
import { withLifecycle } from "./lifecycle.ts";
import { cancelOwedWork } from "./owed-work.ts";
import { cancelWorkerTitleSync } from "./worker-titles.ts";
import { clearSnooze } from "./presentation.ts";
import type { RunnerDatabase } from "./database.ts";
import { advanceGeneration, appendTimelineEvent } from "./steps.ts";

type ArchiveTransition = "unchanged" | "settled" | "active" | "closing";

export type DeferredArchiveStop = {
  readonly run_id: string;
  readonly block_id: string;
  readonly thread_id: string | null;
  readonly request_key: string;
  readonly deferral: string;
};

export type ArchiveStopState = "unfinished" | "settled" | "unknown";

type ArchiveStopJudgement = {
  readonly targets: readonly { readonly runId: string; readonly state: ArchiveStopState }[];
  readonly unresolvedRuns: readonly string[];
  readonly factoryRuns: readonly string[];
};

type ArchiveStopOutcome = "resent" | "withdrawn" | "kept";

function archiveStopDecision(
  judgement: ArchiveStopJudgement,
  owned: readonly string[],
  sending: boolean,
) {
  const owns = (runId: string) => owned.includes(runId);
  const [only, ...others] = judgement.targets;
  if (only && !others.length && only.state === "unfinished" && owns(only.runId))
    return { resend: only.runId };
  const evidenceChanging = sending || owned.join("\n") !== judgement.factoryRuns.join("\n");
  const factoryWorkPending =
    judgement.targets.some((target) => target.state !== "settled" && owns(target.runId)) ||
    judgement.unresolvedRuns.some(owns);
  return evidenceChanging || factoryWorkPending ? ("kept" as const) : ("withdraw" as const);
}

/** An Archive of a Run already archived: no change, unless it is another request's Archive. */
function alreadyArchived(sql: SqlClient.SqlClient, id: string, requestId: string | undefined) {
  if (requestId === undefined)
    return Effect.succeed({ ok: true as const, value: "unchanged" as const });
  return Effect.map(
    sql<{ archive_request_id: string | null }>`SELECT archive_request_id FROM runs WHERE id=${id}`,
    ([run]): Result<ArchiveTransition> =>
      run?.archive_request_id === requestId
        ? { ok: true, value: "unchanged" as const }
        : failure("conflict", "This Run was already archived elsewhere."),
  );
}

export function openRunArchive(database: RunnerDatabase) {
  /** Archive is final. Guards: the Run exists; an Archived Run is left unchanged; this backend
   * owns the database. It closes the gate and advances the generation once. Answers whether the
   * Run changed. An attributed Archive (`requestId`) records its request in the same transaction;
   * a Run already archived is acknowledged only for that request and conflicts for any other. */
  function archive(
    id: string,
    requestId?: string,
  ): Effect.Effect<Result<ArchiveTransition>, unknown> {
    return withLifecycle<ArchiveTransition>(database, id, (sql, run) =>
      Effect.gen(function* () {
        if (run.archived_at) return yield* alreadyArchived(sql, id, requestId);
        if (!(yield* guardsHold(sql, database.owner.token, id, { owner: true })))
          return failure("conflict", "Runner ownership changed.");
        const time = yield* now;
        yield* sql`UPDATE runs SET gate_open=0,archived_at=${time},archive_request_id=${requestId ?? null} WHERE id=${id}`;
        yield* advanceGeneration(sql, id);
        yield* cancelOwedWork(sql, id, time, "archive");
        yield* cancelWorkerTitleSync(sql, id);
        yield* clearSnooze(sql, id);
        yield* appendTimelineEvent(sql, { kind: "run-archived", runId: id, observedAt: time });
        return {
          ok: true as const,
          value: run.settled_at ? "settled" : run.gate_open ? "active" : "closing",
        };
      }),
    );
  }

  function deferArchiveStop(
    runId: string,
    worker: { readonly blockId: string },
    requestKey: string,
  ) {
    return database.mutate(runId, (sql) =>
      Effect.gen(function* () {
        yield* appendTimelineEvent(sql, {
          kind: "worker-stop-deferred",
          runId,
          blockId: worker.blockId,
          executionId: null,
          requestKey,
          deferral: yield* newId,
          observedAt: yield* now,
        });
      }),
    );
  }

  const factoryRuns = (sql: SqlClient.SqlClient, runId: string, threadId: string) =>
    Effect.map(
      sql<{
        execution_id: string;
      }>`SELECT json_extract(result_json,'$.runId') AS execution_id FROM operation_intents WHERE run_id=${runId} AND kind IN ('launch','send') AND state='acknowledged' AND json_extract(result_json,'$.threadId')=${threadId} ORDER BY rowid`,
      (rows) => rows.map((row) => row.execution_id),
    );

  const decideArchiveStop = (
    sql: SqlClient.SqlClient,
    stop: DeferredArchiveStop,
    threadId: string,
    judgement: ArchiveStopJudgement,
  ) =>
    Effect.gen(function* () {
      const owned = yield* factoryRuns(sql, stop.run_id, threadId);
      const sending =
        yield* sql`SELECT 1 FROM operation_intents WHERE run_id=${stop.run_id} AND kind='send' AND state='reserved' AND json_extract(payload_json,'$.threadId')=${threadId}`;
      return archiveStopDecision(judgement, owned, sending.length > 0);
    });

  const factoryThreadRuns = (runId: string, threadId: string) =>
    database.transaction((sql) => factoryRuns(sql, runId, threadId));

  const deferredArchiveStops = () =>
    database.transaction(
      (sql) =>
        sql<DeferredArchiveStop>`SELECT e.run_id,e.block_id,e.cause_id AS request_key,substr(e.source_key,length('stop-deferred:')+1) AS deferral,(SELECT b.thread_id FROM run_blocks b WHERE b.run_id=e.run_id AND b.block_id=e.block_id) AS thread_id FROM runs r CROSS JOIN run_events e ON e.run_id=r.id AND e.source_key>='stop-deferred:' AND e.source_key<'stop-deferred;' WHERE r.archived_at IS NOT NULL AND e.kind='worker-stop-deferred' AND NOT EXISTS(SELECT 1 FROM run_events d WHERE d.run_id=e.run_id AND d.source_key='stop-resolved:'||substr(e.source_key,length('stop-deferred:')+1)) ORDER BY e.sequence`,
    );

  function settleArchiveStop(stop: DeferredArchiveStop, judgement: ArchiveStopJudgement | null) {
    return database.mutate(
      stop.run_id,
      (sql) =>
        Effect.gen(function* (): Effect.fn.Return<ArchiveStopOutcome, unknown> {
          if (
            !(yield* guardsHold(sql, database.owner.token, stop.run_id, {
              owner: true,
              liveEnvironment: true,
            }))
          )
            return "kept";
          const resolved =
            yield* sql`SELECT 1 FROM run_events WHERE run_id=${stop.run_id} AND source_key=${"stop-resolved:" + stop.deferral}`;
          if (resolved.length) return "kept";
          const decision =
            judgement && stop.thread_id
              ? yield* decideArchiveStop(sql, stop, stop.thread_id, judgement)
              : "withdraw";
          if (decision === "kept") return "kept";
          const target = decision === "withdraw" ? null : decision.resend;
          yield* appendTimelineEvent(sql, {
            kind: target ? "worker-stop-resent" : "worker-stop-withdrawn",
            runId: stop.run_id,
            blockId: stop.block_id,
            executionId: target,
            requestKey: stop.request_key,
            deferral: stop.deferral,
            observedAt: yield* now,
          });
          return target ? "resent" : "withdrawn";
        }),
      (outcome) => outcome !== "kept",
    );
  }

  return {
    archive,
    deferArchiveStop,
    deferredArchiveStops,
    factoryThreadRuns,
    settleArchiveStop,
  };
}
