import { expect, it } from "@effect/vitest";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const directory = new URL("../src/migrations/", import.meta.url);
const COMPACT_TITLE = "140_title_thread_compact_title.sql";
const DIRECT_TITLES = "145_direct_run_titles.sql";

function apply(database: DatabaseSync, file: string) {
  for (const statement of readFileSync(new URL(file, directory), "utf8")
    .split(/^-- statement-breakpoint\s*$/m)
    .filter((part) => part.trim()))
    database.exec(statement);
}

function generation(
  id: string,
  runId: string,
  launchSentAt: string | null,
  threadId: string | null,
) {
  return `INSERT INTO run_title_generations
    (id, run_id, state, provider_instance_id, model_id, model_options_json, model_label,
      prompt_version, deadline_at, automatic_title, created_at, launch_sent_at, thread_id)
    VALUES ('${id}', '${runId}', 'pending', 'provider', 'model', '[]', 'Model', 1,
      '2026-12-01T09:00:00.000Z', 'Auto', '2026-12-01T08:00:00.000Z',
      ${launchSentAt ? `'${launchSentAt}'` : "NULL"}, ${threadId ? `'${threadId}'` : "NULL"})`;
}

function binding(
  id: string,
  state: { compact: 0 | 1; inflight: string | null; dispatched: string | null; request: string },
) {
  return `INSERT INTO run_thread_bindings
    (id, run_id, block_id, environment_id, thread_id, role, title_target_compact,
      title_inflight_request_id, title_last_dispatched_key, title_request_id)
    VALUES ('${id}', 'run-a', '${id}', 'env', 'thread-${id}', 'worker', ${state.compact},
      ${state.inflight ? `'${state.inflight}'` : "NULL"},
      ${state.dispatched ? `'${state.dispatched}'` : "NULL"}, '${state.request}')`;
}

function seedBindings(database: DatabaseSync) {
  for (const sql of [
    binding("inflight-compact", { compact: 1, inflight: "r1", dispatched: null, request: "r1" }),
    binding("dispatched-compact", { compact: 1, inflight: null, dispatched: "r2", request: "r2" }),
    binding("queued-compact", { compact: 1, inflight: null, dispatched: null, request: "r3" }),
    binding("stale-dispatch", { compact: 1, inflight: null, dispatched: "old", request: "r4" }),
    binding("inflight-full", { compact: 0, inflight: "r5", dispatched: null, request: "r5" }),
  ])
    database.exec(sql);
}

function released(before = COMPACT_TITLE) {
  const database = new DatabaseSync(":memory:");
  for (const file of readdirSync(directory)
    .filter((name) => name.endsWith(".sql") && name < before)
    .sort())
    apply(database, file);
  database.exec("PRAGMA foreign_keys = OFF");
  return database;
}

it("an upgrade leaves every title generation legacy, so a launch sent before it is never grouped or renamed", () => {
  // Arrange
  const database = released();
  database.exec(generation("sent-bound", "run-a", "2026-12-01T08:01:00.000Z", "thread-1"));
  database.exec(generation("sent-lost-reply", "run-b", "2026-12-01T08:01:00.000Z", null));
  database.exec(generation("unsent", "run-c", null, null));

  // Act
  apply(database, COMPACT_TITLE);

  // Assert
  expect(
    database
      .prepare(
        "SELECT id, title_naming, group_membership, title_sync_state, title_compact_sent FROM run_title_generations ORDER BY rowid",
      )
      .all()
      .map((row) => ({ ...row })),
  ).toStrictEqual([
    {
      id: "sent-bound",
      title_naming: "legacy",
      group_membership: null,
      title_sync_state: null,
      title_compact_sent: 0,
    },
    {
      id: "sent-lost-reply",
      title_naming: "legacy",
      group_membership: null,
      title_sync_state: null,
      title_compact_sent: 0,
    },
    {
      id: "unsent",
      title_naming: "legacy",
      group_membership: null,
      title_sync_state: null,
      title_compact_sent: 0,
    },
  ]);
  database.close();
});

it("an upgrade marks only Worker bindings whose compact rename already left AgentEasel as compact-sent", () => {
  // Arrange
  const database = released();
  seedBindings(database);

  // Act
  apply(database, COMPACT_TITLE);

  // Assert
  expect(
    Object.fromEntries(
      database
        .prepare("SELECT id, title_compact_sent FROM run_thread_bindings ORDER BY rowid")
        .all()
        .map((row) => [row.id, row.title_compact_sent]),
    ),
  ).toStrictEqual({
    "inflight-compact": 1,
    "dispatched-compact": 1,
    "queued-compact": 0,
    "stale-dispatch": 0,
    "inflight-full": 0,
  });
  database.close();
});

it("upgrading to direct titles retains a selected T3 Worker and historical generation", () => {
  // Arrange
  const db = released(DIRECT_TITLES);
  db.exec(generation("old", "old-run", "2026-12-01T08:01:00.000Z", "thread"));
  db.exec(
    "UPDATE run_title_settings SET enabled=1,provider_instance_id='codex',model_id='sol',model_options_json='[]',revision=9",
  );
  const old = db.prepare("SELECT * FROM run_title_generations").get();
  const setting = db.prepare("SELECT * FROM run_title_settings").get();

  // Act
  apply(db, DIRECT_TITLES);

  // Assert
  expect(db.prepare("SELECT * FROM run_title_settings").get()).toEqual({
    ...setting,
    mode: "t3",
    direct_enabled: 0,
  });
  expect(db.prepare("SELECT * FROM run_title_generations").get()).toEqual({
    ...old,
    direct_revision: null,
    direct_prompt: null,
    direct_sent_at: null,
  });
  db.close();
});
