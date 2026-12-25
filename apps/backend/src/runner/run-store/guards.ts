import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/** The guard facts a transition declares. Every named fact must hold inside its transaction. */
export type GuardFacts = {
  /** This backend still owns the database. */
  readonly owner?: true;
  readonly notArchived?: true;
  readonly liveEnvironment?: true;
  readonly liveContext?: string;
  readonly gateOpen?: true;
  /** The generation the caller's read was made at; the Run must not have moved since. */
  readonly generation?: number;
};

type Held = {
  archived_at: string | null;
  gate_open: number;
  generation: number;
  token: string | null;
  live_context: string | null;
  same_environment: number | null;
};

/** Whether the Run exists and every declared guard fact holds. */
export function guardsHold(
  sql: SqlClient.SqlClient,
  ownerToken: string,
  runId: string,
  facts: GuardFacts,
) {
  const checks: Record<keyof GuardFacts, (held: Held) => boolean> = {
    owner: (held) => held.token === ownerToken,
    notArchived: (held) => !held.archived_at,
    liveEnvironment: (held) => held.same_environment === 1,
    liveContext: (held) => held.live_context === facts.liveContext,
    gateOpen: (held) => Boolean(held.gate_open),
    generation: (held) => held.generation === facts.generation,
  };
  const declared = (Object.keys(checks) as (keyof GuardFacts)[]).filter(
    (fact) => facts[fact] !== undefined,
  );
  return Effect.map(
    sql<Held>`SELECT r.archived_at,r.gate_open,r.generation,o.token,c.context_id AS live_context,
        (accepted.endpoint=live.endpoint AND accepted.environment_id=live.environment_id) AS same_environment
      FROM runs r JOIN t3_authorization_contexts accepted ON accepted.id=r.context_id
      LEFT JOIN runner_owner o ON o.singleton=1 LEFT JOIN t3_connection c ON c.singleton=1
      LEFT JOIN t3_authorization_contexts live ON live.id=c.context_id WHERE r.id=${runId}`,
    ([held]) => !!held && declared.every((fact) => checks[fact](held)),
  );
}

export const invocationActive = (sql: SqlClient.SqlClient, block: "b" | "run_blocks") =>
  sql`NOT EXISTS(SELECT 1 FROM subflow_invocations i WHERE i.id=${sql.literal(block)}.invocation_id AND i.state<>'active')`;

export const openRunHolds = (
  sql: SqlClient.SqlClient,
  ownerToken: string,
  run: { readonly id: string; readonly generation: number },
) =>
  guardsHold(sql, ownerToken, run.id, {
    owner: true,
    notArchived: true,
    liveEnvironment: true,
    gateOpen: true,
    generation: run.generation,
  });

export function pendingHandoffHolds(
  sql: SqlClient.SqlClient,
  ownerToken: string,
  current: { readonly id: string; readonly generation: number },
  handoffId: string,
) {
  return Effect.gen(function* () {
    if (!(yield* openRunHolds(sql, ownerToken, current))) return false;
    const pending =
      yield* sql`SELECT id FROM operation_intents WHERE id=${handoffId} AND kind='handoff' AND state='pending'`;
    return pending.length > 0;
  });
}
