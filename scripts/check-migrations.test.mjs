import assert from "node:assert/strict";
import test from "node:test";
import { validateMigrationFiles } from "./check-migrations.mjs";

await test("accepts valid single-statement chunks and triggers with nested CASE END", () => {
  // Arrange
  const entries = [
    {
      name: "001_init.sql",
      sql: [
        "CREATE TABLE items (id TEXT PRIMARY KEY);",
        "-- statement-breakpoint",
        "CREATE TRIGGER guard_items BEFORE UPDATE ON items BEGIN",
        "  SELECT CASE WHEN NEW.id = '' THEN RAISE(ABORT, 'empty') END;",
        "END;",
      ].join("\n"),
    },
  ];

  // Act
  const issues = validateMigrationFiles(entries);

  // Assert
  assert.deepEqual(issues, []);
});

await test("rejects explicit transactions, multiple statements in one chunk, bad names, and duplicate versions", () => {
  // Arrange
  const entries = [
    { name: "001_first.sql", sql: "BEGIN TRANSACTION;\nCREATE TABLE a (id TEXT);" },
    { name: "001_dup.sql", sql: "CREATE TABLE b (id TEXT); CREATE TABLE c (id TEXT);" },
    { name: "bad-name.sql", sql: "CREATE TABLE d (id TEXT);" },
  ];

  // Act
  const issues = validateMigrationFiles(entries);

  // Assert
  assert.equal(issues.length, 4);
  assert.match(issues[0], /explicit BEGIN\/COMMIT\/ROLLBACK/);
  assert.match(issues[1], /duplicate version 001/);
  assert.match(issues[2], /multiple SQL statements/);
  assert.match(issues[3], /filename must match/);
});
