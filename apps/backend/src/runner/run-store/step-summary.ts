import type { FlowGraph, RunBlock, RunStepState, RunStepSummary } from "@agent-easel/contracts";
import { reachableBlocks } from "@agent-easel/flow-layout";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { readFlowRevision } from "../../flow-revisions.ts";

type StepPlan = readonly { readonly blockId: string; readonly name: string }[];

const routing = new Set<FlowGraph["blocks"][number]["kind"]>(["condition", "join"]);

function stepPlan(graph: FlowGraph): StepPlan {
  return reachableBlocks(graph)
    .filter((block) => !routing.has(block.kind))
    .map((block) => ({ blockId: block.id, name: block.name }));
}

function stepState(state: RunBlock["state"] | undefined): RunStepState {
  switch (state) {
    case undefined:
    case "not-started":
      return "notReached";
    case "finished":
    case "pass-through":
    case "stopped":
      return "finished";
    case "working":
    case "sent":
    case "waiting":
    case "error":
      return "working";
  }
}

export function stepSummaries() {
  const plans = new Map<string, StepPlan>();
  return Effect.fnUntraced(function* (
    sql: SqlClient.SqlClient,
    runs: readonly {
      readonly id: string;
      readonly flowRevisionId: string;
      readonly flowHasEndings: boolean;
      readonly resultRecorded: boolean;
    }[],
  ) {
    for (const revisionId of new Set(runs.map((run) => run.flowRevisionId)))
      if (!plans.has(revisionId))
        plans.set(revisionId, stepPlan((yield* readFlowRevision(sql, revisionId)).graph));
    const recorded = new Map<string, RunBlock["state"]>();
    for (const row of yield* sql<{
      run_id: string;
      block_id: string;
      state: RunBlock["state"];
    }>`SELECT b.run_id,b.block_id,b.state FROM run_blocks b JOIN runs r ON r.id=b.run_id
      WHERE r.archived_at IS NULL AND b.invocation_id IS NULL`)
      recorded.set(`${row.run_id}/${row.block_id}`, row.state);
    return new Map(
      runs.map((run): [string, RunStepSummary] => {
        return [
          run.id,
          {
            items: plans.get(run.flowRevisionId)!.map((step) => ({
              ...step,
              state: stepState(recorded.get(`${run.id}/${step.blockId}`)),
            })),
            end: run.flowHasEndings ? { state: run.resultRecorded ? "reached" : "open" } : null,
          },
        ];
      }),
    );
  });
}
