import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { newId } from "../ids.ts";
import { now } from "../time.ts";
import type { OwedDelivery } from "./deliveries.ts";

export type DeliveryState =
  | "owed"
  | "sending"
  | "delivered"
  | "failed"
  | "unknown"
  | "cancelled"
  | "lost"
  | "retired";

export const oweDelivery = (sql: SqlClient.SqlClient, owed: OwedDelivery) =>
  Effect.gen(function* () {
    const id = yield* newId;
    const createdAt = yield* now;
    const { destination, problem = null } = owed;
    const text = typeof owed.text === "string" ? owed.text : owed.text(id);
    yield* sql`INSERT INTO chat_deliveries (id,purpose,action_id,run_id,guild_id,parent_channel_id,thread_id,project_ids_json,text,state,problem,problem_at,created_at)
      VALUES (${id},${owed.purpose},${owed.actionId ?? null},${owed.runId ?? null},${destination.guildId},${destination.parentChannelId},${destination.threadId},
        ${JSON.stringify(owed.projectIds)},${text},${problem === null ? "owed" : "failed"},${problem},${problem === null ? null : createdAt},${createdAt})`;
    return id;
  });

export const reviseDelivery = (
  sql: SqlClient.SqlClient,
  current: { readonly id: string; readonly state: DeliveryState; readonly text: string },
  text: string,
  state: DeliveryState,
) =>
  Effect.gen(function* () {
    if (state !== current.state)
      yield* sql`UPDATE chat_deliveries SET text=${text},state=${state},next_attempt_at=NULL,problem=NULL,problem_at=NULL WHERE id=${current.id}`;
    else if (text !== current.text)
      yield* sql`UPDATE chat_deliveries SET text=${text} WHERE id=${current.id}`;
  });
