import * as Effect from "effect/Effect";
import type { T3Threads } from "../t3/threads.ts";
import type { Delivery, RunStore } from "./run-store/run-store.ts";
import type { RunRow } from "./runner-types.ts";
import { failureRecoveryState, readWorkerThread } from "./worker-thread.ts";
/** Request report assesses a finished worker thread whose latest run is the one it was asked for. */
function reportRequestStatus(t3: T3Threads, run: RunRow, threadId: string, executionId: string) {
  return Effect.tryPromise(async () => {
    const { finished, latest } = await readWorkerThread(t3, run, threadId);
    if (latest?.runId !== executionId || latest.status !== "completed") return "superseded";
    return finished ? "ready" : "busy";
  });
}

export function recoveryReady(t3: T3Threads, run: RunRow, threadId: string, executionId: string) {
  return Effect.map(
    reportRequestStatus(t3, run, threadId, executionId),
    (status) => status === "ready",
  );
}

function contentFilterRecoveryStatus(
  t3: T3Threads,
  run: RunRow,
  threadId: string,
  executionId: string,
) {
  return Effect.tryPromise(async () => {
    const worker = await readWorkerThread(t3, run, threadId);
    if (worker.thread.pendingRequestCount > 0) return "pending-request" as const;
    const state = failureRecoveryState(worker, executionId);
    if (state === "wait") return "unavailable" as const;
    if (state === "superseded") return "thread-activity" as const;
    return "ready" as const;
  }).pipe(Effect.catch(() => Effect.succeed("unavailable" as const)));
}

export function recoveryDispatchGeneration(
  store: RunStore,
  t3: T3Threads,
  runRow: RunRow,
  intent: Delivery,
) {
  return Effect.gen(function* () {
    if (!intent.cause.startsWith("recovery:") || intent.state !== "pending") return undefined;
    const current = yield* store.readRun(runRow.id);
    if (!current) return null;
    const target = JSON.parse(intent.target_json) as {
      threadId: string;
    };
    const recovery = yield* store.recoverySource(intent.id);
    if (!recovery) {
      yield* store.noteUnresolved(
        intent,
        "Recovery target has new activity or pending attention; the accepted request remains unsent.",
      );
      return null;
    }
    if (recovery.kind === "content-filter") {
      if (!(yield* store.contentFilterEligible(runRow.id, intent.id))) {
        yield* store.cancelRecovery(runRow.id, intent.id, intent.block_id, "ineligible");
        return null;
      }
      const status = yield* contentFilterRecoveryStatus(
        t3,
        current,
        target.threadId,
        recovery.source_execution_id,
      );
      if (status === "unavailable") return null;
      if (status !== "ready") {
        yield* store.cancelRecovery(runRow.id, intent.id, intent.block_id, status);
        return null;
      }
      return current.generation;
    }
    const status = yield* reportRequestStatus(
      t3,
      current,
      target.threadId,
      recovery.source_execution_id,
    );
    if (status === "ready") return current.generation;
    if (status === "superseded")
      yield* store.cancelRecovery(runRow.id, intent.id, intent.block_id, "thread-activity");
    else
      yield* store.noteUnresolved(
        intent,
        "The worker thread is busy in T3 Code; the accepted request remains unsent.",
      );
    return null;
  });
}
