import { expect, it } from "@effect/vitest";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const directory = new URL("../src/migrations/", import.meta.url);
const DISPLAY_ORDINAL = "139_subflow_display_ordinal.sql";

function apply(database: DatabaseSync, file: string) {
  for (const statement of readFileSync(new URL(file, directory), "utf8")
    .split(/^-- statement-breakpoint\s*$/m)
    .filter((part) => part.trim()))
    database.exec(statement);
}

function invocation(id: string, runId: string, placement: string, number: number) {
  return `INSERT INTO subflow_invocations
    (id, run_id, placement_block_id, flow_id, number, input, entry_input, state, arrived_at)
    VALUES ('${id}', '${runId}', '${placement}', 'flow', ${number}, '', 0, 'returned',
      '2026-12-01T08:00:00.000Z')`;
}

function upgradedWithInvocations() {
  const database = new DatabaseSync(":memory:");
  for (const file of readdirSync(directory)
    .filter((name) => name.endsWith(".sql") && name < DISPLAY_ORDINAL)
    .sort())
    apply(database, file);
  database.exec("PRAGMA foreign_keys = OFF");
  for (const sql of [
    invocation("z-last-id", "run-a", "panel", 1),
    invocation("b-nested", "run-a", "nested", 1),
    invocation("m-second-of-panel", "run-a", "panel", 2),
    invocation("only", "run-b", "panel", 1),
    invocation("second-of-b", "run-b", "other", 1),
  ])
    database.exec(sql);
  return database;
}

const ordinals = (database: DatabaseSync) =>
  Object.fromEntries(
    database
      .prepare("SELECT id, display_ordinal FROM subflow_invocations ORDER BY rowid")
      .all()
      .map((row) => [row.id, row.display_ordinal]),
  );

it("an upgrade numbers each Run's existing invocations in creation order, counting every placement", () => {
  // Arrange
  const database = upgradedWithInvocations();

  // Act
  apply(database, DISPLAY_ORDINAL);

  // Assert
  expect(ordinals(database)).toStrictEqual({
    "z-last-id": 1,
    "b-nested": 2,
    "m-second-of-panel": 3,
    only: 1,
    "second-of-b": 2,
  });
  database.close();
});

it("an upgrade leaves the per-placement queue numbers unchanged", () => {
  // Arrange
  const database = upgradedWithInvocations();
  const queue = () =>
    database.prepare("SELECT id, number FROM subflow_invocations ORDER BY rowid").all();
  const before = queue();

  // Act
  apply(database, DISPLAY_ORDINAL);

  // Assert
  expect(queue()).toStrictEqual(before);
  database.close();
});

it("two invocations of one Run can never share a display ordinal", () => {
  // Arrange
  const database = upgradedWithInvocations();
  apply(database, DISPLAY_ORDINAL);

  // Act
  const duplicate = () =>
    database.exec(`INSERT INTO subflow_invocations
      (id, run_id, placement_block_id, flow_id, number, display_ordinal, input, entry_input, state, arrived_at)
      VALUES ('dup', 'run-b', 'third', 'flow', 1, 1, '', 0, 'queued', '2026-12-01T09:00:00.000Z')`);

  // Assert
  expect(duplicate).toThrow(/UNIQUE/u);
  database.close();
});
