import type { RunTitleGenerationState } from "@agent-easel/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { newId } from "../../ids.ts";
import type { SettlementReason } from "./settlement.ts";

/** A decision made from an earlier read of the Run is refused once its generation moves. */
export function advanceGeneration(sql: SqlClient.SqlClient, runId: string) {
  return sql`UPDATE runs SET generation=generation+1 WHERE id=${runId}`;
}

/** A Run timeline event by kind; its stored source key (the idempotency key) is derived here. */
export type TimelineEvent = { readonly runId: string; readonly observedAt: string } & (
  | { readonly kind: "started" }
  | {
      readonly kind:
        | "subflow-ending-accepted"
        | "subflow-released"
        | "subflow-nothing-returned"
        | "subflow-report-ignored";
      readonly blockId: string;
      readonly invocationId: string;
    }
  | { readonly kind: "run-settled"; readonly reason: SettlementReason }
  | { readonly kind: "run-activated"; readonly blockId: string; readonly reportId?: string }
  | { readonly kind: "run-archived" }
  | { readonly kind: "ending-reached"; readonly endingId: string }
  /** The user confirmed manual settlement (attempt 1) or retried it. */
  | { readonly kind: "settlement-requested"; readonly attempt: number }
  | {
      readonly kind: "worker-stop-requested";
      readonly blockId: string;
      /** The run T3 last showed on the worker thread before Stop was requested. */
      readonly executionId: string | null;
      readonly requestKey: string;
    }
  /** Settlement confirmed finished a worker thread whose Stop T3 acknowledged. */
  | {
      readonly kind: "worker-stopped";
      readonly blockId: string;
      readonly executionId: string | null;
      readonly engineStatus: string | null;
    }
  | { readonly kind: "operation-cancelled"; readonly blockId: string; readonly intentId: string }
  | { readonly kind: "human-cancelled"; readonly blockId: string; readonly occurrenceId: string }
  | {
      readonly kind: "attention-appeared";
      /** Null for a Run-level matter. */
      readonly blockId: string | null;
      readonly executionId: string;
      readonly attentionId: string;
    }
  | { readonly kind: "attention-appeared"; readonly blockId: string; readonly occurrenceId: string }
  | {
      readonly kind: "attention-settled";
      readonly blockId: string | null;
      readonly executionId: string;
      readonly attentionId: string;
      readonly bindingId?: string;
    }
  | { readonly kind: "attention-settled"; readonly blockId: string; readonly occurrenceId: string }
  | {
      readonly kind: "report-accepted" | "working-reported";
      readonly blockId: string;
      readonly executionId: string | null;
      readonly reportId: string;
    }
  | {
      readonly kind: "handoff-held" | "handoff-created";
      readonly blockId: string;
      readonly cause: string;
      readonly intentId: string;
    }
  | { readonly kind: "human-answered"; readonly blockId: string; readonly occurrenceId: string }
  | { readonly kind: "human-waiting"; readonly blockId: string; readonly occurrenceId: string }
  | {
      readonly kind: "wait-started" | "wait-forwarded" | "wait-continued" | "wait-cancelled";
      readonly blockId: string;
      readonly arrivalId: string;
    }
  /** A Condition numbered an arrival and selected its output. */
  | {
      readonly kind: "condition-selected";
      readonly blockId: string;
      readonly conditionArrivalId: string;
    }
  | {
      readonly kind: "join-round-forwarded" | "join-round-cancelled";
      readonly blockId: string;
      readonly joinRoundId: string;
    }
  | {
      readonly kind: "handoff-released" | "operation-unresolved";
      readonly blockId: string;
      readonly intentId: string;
    }
  | {
      /** About the delivery that reached a Continuation: it waits behind the prompt, the prompt
       * visit's response went out, or it passed through unchanged. */
      readonly kind: "continuation-queued" | "continuation-forwarded" | "continuation-passed";
      readonly blockId: string;
      readonly intentId: string;
    }
  | { readonly kind: "notification-sent"; readonly blockId: string; readonly intentId: string }
  | {
      readonly kind: "send-acknowledged" | "launch-acknowledged" | "continuation-prompt-sent";
      readonly blockId: string;
      readonly executionId: string;
      readonly intentId: string;
      readonly engineStatus: string;
    }
  | {
      readonly kind: "report-recovery-requested";
      readonly blockId: string;
      readonly executionId: string;
      readonly intentId: string;
      readonly automatic?: { readonly attempt: number; readonly maxAttempts: number };
    }
  | {
      readonly kind: "content-filter-retry-scheduled";
      readonly blockId: string;
      readonly executionId: string;
      readonly intentId: string;
      readonly attempt: number;
      readonly maxAttempts: number;
    }
  | {
      readonly kind: "execution-observed";
      readonly blockId: string;
      readonly executionId: string;
      readonly bindingId: string;
      readonly engineStatus: string;
    }
  /** The Run's title generation dispatched its title thread's launch, or reached its outcome. The
   * Run is the actor: a title generation is not a Block. */
  | {
      readonly kind: `title-generation-${"started" | Exclude<RunTitleGenerationState, "pending">}`;
    }
);

type StoredEvent = {
  blockId: string | null;
  executionId: string | null;
  bindingId?: string;
  engineStatus?: string;
  sourceKey: string;
  causeId: string | null;
};

/** Events about one Handoff or delivery, keyed by it. */
type DeliveryEvent = Extract<TimelineEvent, { readonly intentId: string }>;

function storedDeliveryEvent(event: DeliveryEvent) {
  return Effect.gen(function* (): Effect.fn.Return<StoredEvent> {
    const about = { blockId: event.blockId, executionId: null, causeId: event.intentId };
    switch (event.kind) {
      case "operation-cancelled":
        return { ...about, sourceKey: "cancelled:" + event.intentId };
      case "handoff-held":
      case "handoff-created":
        return { ...about, sourceKey: event.cause };
      case "handoff-released":
        return { ...about, sourceKey: "release:" + event.intentId };
      case "operation-unresolved":
        return { ...about, sourceKey: yield* newId };
      case "report-recovery-requested":
        return {
          ...about,
          executionId: event.executionId,
          ...(event.automatic
            ? {
                engineStatus: `attempt ${event.automatic.attempt} of ${event.automatic.maxAttempts}`,
              }
            : {}),
          sourceKey: "recovery:" + event.intentId,
        };
      case "content-filter-retry-scheduled":
        return {
          ...about,
          executionId: event.executionId,
          engineStatus: `attempt ${event.attempt} of ${event.maxAttempts}`,
          sourceKey: "content-filter-retry:" + event.intentId,
        };
      case "continuation-queued":
      case "continuation-forwarded":
      case "continuation-passed":
      case "notification-sent":
        return { ...about, sourceKey: `${event.kind}:${event.intentId}` };
      case "send-acknowledged":
      case "launch-acknowledged":
      case "continuation-prompt-sent":
        return {
          ...about,
          executionId: event.executionId,
          engineStatus: event.engineStatus,
          sourceKey: "ack:" + event.intentId,
        };
    }
  });
}

/** Events about one Wait arrival, keyed by it. */
type WaitEvent = Extract<TimelineEvent, { readonly arrivalId: string }>;

const storedWaitEvent = (event: WaitEvent): StoredEvent => ({
  blockId: event.blockId,
  executionId: null,
  sourceKey: `${event.kind}:${event.arrivalId}`,
  causeId: event.arrivalId,
});

type JoinEvent = Extract<TimelineEvent, { readonly joinRoundId: string }>;

const storedJoinEvent = (event: JoinEvent): StoredEvent => ({
  blockId: event.blockId,
  executionId: null,
  sourceKey: `${event.kind}:${event.joinRoundId}`,
  causeId: event.joinRoundId,
});

/** Events about the Run's lifecycle: settling, returning to Active, archiving, and the
 * confirmed manual settlement that stops its workers. */
type LifecycleEvent = Extract<
  TimelineEvent,
  {
    readonly kind:
      | "run-settled"
      | "run-activated"
      | "run-archived"
      | "settlement-requested"
      | "worker-stop-requested"
      | "worker-stopped";
  }
>;

const LIFECYCLE_KINDS: ReadonlySet<TimelineEvent["kind"]> = new Set<LifecycleEvent["kind"]>([
  "run-settled",
  "run-activated",
  "run-archived",
  "settlement-requested",
  "worker-stop-requested",
  "worker-stopped",
]);

const isLifecycleEvent = (event: TimelineEvent): event is LifecycleEvent =>
  LIFECYCLE_KINDS.has(event.kind);

function storedLifecycleEvent(event: LifecycleEvent) {
  return Effect.gen(function* (): Effect.fn.Return<StoredEvent> {
    switch (event.kind) {
      case "run-settled":
        return {
          blockId: null,
          executionId: null,
          sourceKey: "settled:" + (yield* newId),
          causeId: event.reason,
        };
      case "run-activated":
        return {
          blockId: event.blockId,
          executionId: null,
          sourceKey: "activated:" + (yield* newId),
          causeId: event.reportId ?? null,
        };
      case "run-archived":
        return { blockId: null, executionId: null, sourceKey: "archived", causeId: null };
      case "settlement-requested":
        return {
          blockId: null,
          executionId: null,
          sourceKey: `settlement-requested:${event.attempt}`,
          causeId: String(event.attempt),
        };
      case "worker-stop-requested":
        return {
          blockId: event.blockId,
          executionId: event.executionId,
          sourceKey: "stop-requested:" + event.requestKey,
          causeId: event.requestKey,
        };
      case "worker-stopped":
        return {
          blockId: event.blockId,
          executionId: event.executionId,
          ...(event.engineStatus === null ? {} : { engineStatus: event.engineStatus }),
          sourceKey: "worker-stopped:" + event.blockId,
          causeId: null,
        };
    }
  });
}

type TitleEvent = Extract<TimelineEvent, { readonly kind: `title-generation-${string}` }>;

const isTitleEvent = (event: TimelineEvent): event is TitleEvent =>
  event.kind.startsWith("title-generation-");

/** A Run generates its title at most once, so its outcome key admits exactly one outcome event.
 * It names no cause: the generation's id is its capability and never appears in Run reads. */
const storedTitleEvent = (event: TitleEvent): StoredEvent => ({
  blockId: null,
  executionId: null,
  sourceKey:
    event.kind === "title-generation-started"
      ? "title-generation-started"
      : "title-generation-outcome",
  causeId: null,
});

function storedInvocationEvent(event: Extract<TimelineEvent, { readonly invocationId: string }>) {
  return Effect.gen(function* (): Effect.fn.Return<StoredEvent> {
    const identity = event.kind === "subflow-report-ignored" ? yield* newId : event.invocationId;
    return {
      blockId: event.blockId,
      executionId: null,
      sourceKey: event.kind + ":" + identity,
      causeId: event.invocationId,
    };
  });
}

function stored(
  event: Exclude<
    TimelineEvent,
    WaitEvent | JoinEvent | Extract<TimelineEvent, { readonly invocationId: string }>
  >,
) {
  return Effect.gen(function* (): Effect.fn.Return<StoredEvent> {
    if ("intentId" in event) return yield* storedDeliveryEvent(event);
    if (isTitleEvent(event)) return storedTitleEvent(event);
    if (isLifecycleEvent(event)) return yield* storedLifecycleEvent(event);
    switch (event.kind) {
      case "started":
        return { blockId: null, executionId: null, sourceKey: "start", causeId: null };
      case "ending-reached":
        return {
          blockId: null,
          executionId: null,
          sourceKey: "ending-reached",
          causeId: event.endingId,
        };
      case "execution-observed":
        return {
          blockId: event.blockId,
          executionId: event.executionId,
          bindingId: event.bindingId,
          engineStatus: event.engineStatus,
          sourceKey: yield* newId,
          causeId: null,
        };
      case "human-cancelled":
        return {
          blockId: event.blockId,
          executionId: null,
          sourceKey: "human-cancelled:" + event.occurrenceId,
          causeId: event.occurrenceId,
        };
      case "attention-appeared":
        return "occurrenceId" in event
          ? {
              blockId: event.blockId,
              executionId: null,
              sourceKey: "human-attention:" + event.occurrenceId,
              causeId: event.occurrenceId,
            }
          : {
              blockId: event.blockId,
              executionId: event.executionId,
              sourceKey: "attention:" + event.attentionId,
              causeId: event.attentionId,
            };
      case "attention-settled":
        return "occurrenceId" in event
          ? {
              blockId: event.blockId,
              executionId: null,
              sourceKey: "human-settled:" + event.occurrenceId,
              causeId: event.occurrenceId,
            }
          : {
              blockId: event.blockId,
              executionId: event.executionId,
              ...(event.bindingId === undefined ? {} : { bindingId: event.bindingId }),
              sourceKey: "attention-settled:" + event.attentionId,
              causeId: event.attentionId,
            };
      case "report-accepted":
      case "working-reported":
        return {
          blockId: event.blockId,
          executionId: event.executionId,
          sourceKey: (event.kind === "report-accepted" ? "report:" : "working:") + event.reportId,
          causeId: event.reportId,
        };
      case "condition-selected":
        return {
          blockId: event.blockId,
          executionId: null,
          sourceKey: "condition-selected:" + event.conditionArrivalId,
          causeId: event.conditionArrivalId,
        };
      case "human-answered":
      case "human-waiting":
        return {
          blockId: event.blockId,
          executionId: null,
          sourceKey:
            (event.kind === "human-answered" ? "human-answer:" : "human:") + event.occurrenceId,
          causeId: event.occurrenceId,
        };
    }
  });
}

export function appendTimelineEvent(sql: SqlClient.SqlClient, event: TimelineEvent) {
  return Effect.gen(function* () {
    const { blockId, executionId, bindingId, engineStatus, sourceKey, causeId } =
      "arrivalId" in event
        ? storedWaitEvent(event)
        : "joinRoundId" in event
          ? storedJoinEvent(event)
          : "invocationId" in event
            ? yield* storedInvocationEvent(event)
            : yield* stored(event);
    const idempotent =
      event.kind === "handoff-released" ||
      event.kind === "worker-stop-requested" ||
      event.kind === "title-generation-started";
    yield* sql`INSERT INTO run_events(run_id,block_id,execution_id,binding_id,kind,source_key,cause_id,observed_at,engine_status) VALUES(${event.runId},${blockId},${executionId},${bindingId ?? null},${event.kind},${sourceKey},${causeId},${event.observedAt},${engineStatus ?? null}) ${idempotent ? sql`ON CONFLICT DO NOTHING` : sql``}`;
  });
}
