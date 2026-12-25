import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { FlowBlock } from "@agent-easel/contracts";
import { appendFlowRevision } from "../../src/flow-revisions.ts";
import { newId } from "../../src/ids.ts";

export const missingBoundaryFlowId = "00000000-0000-4000-8000-000000000000";

export function boundaryPlacementPath() {
  return [...Array.from({ length: 1662 }, () => "\u0001".repeat(200)), "\u0001".repeat(90)];
}

export function boundaryArguments(flowId = missingBoundaryFlowId, over = 0) {
  const placementPath = boundaryPlacementPath();
  placementPath[placementPath.length - 1] += "a".repeat(4 + over);
  return { flowId, placementPath };
}

export function saveBoundaryPlacement(databasePath: string) {
  const placementPath = boundaryPlacementPath();
  const position = { x: 400, y: 0 };
  const savedAt = "2026-11-07T08:00:00.000Z";
  const save = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const flowIds = yield* Effect.forEach([...placementPath, "leaf"], () => newId);
    const blocks = [
      ...placementPath.map((id, index): FlowBlock => ({
        id,
        kind: "subflow",
        name: "p",
        flowId: flowIds[index + 1]!,
        position,
      })),
      {
        id: "review",
        name: "Review",
        kind: "wait",
        duration: { amount: 1, unit: "minutes" },
        position,
      } satisfies FlowBlock,
    ];
    yield* sql.withTransaction(
      Effect.forEach(
        blocks,
        (block, index) =>
          Effect.gen(function* () {
            const id = flowIds[index]!;
            yield* sql`INSERT INTO flows (id, created_at) VALUES (${id}, ${savedAt})`;
            yield* appendFlowRevision(sql, {
              id,
              revision: 1,
              name: "p",
              graph: {
                flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [block.id] },
                blocks: [block],
                connections: [],
              },
              workspace: { mode: "worktree", base: { kind: "default" } },
              savedAt,
            });
          }),
        { discard: true },
      ),
    );
    return { flowId: flowIds[0]!, placementPath, placementFlowIds: flowIds.slice(1) };
  });
  return Effect.runPromise(
    save.pipe(Effect.provide(SqliteClient.layer({ filename: databasePath }))),
  );
}
