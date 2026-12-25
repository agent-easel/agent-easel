import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  findLateMigrations,
  findMutatedReleasedMigrations,
  resolveMigrationBase,
  validateMigrationFiles,
} from "./check-migrations.mjs";

const migrationsDir = "apps/backend/src/migrations";

function git(cwd, ...args) {
  return execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

function branchOffReleasedMigrations001And002(t) {
  const cwd = mkdtempSync(join(tmpdir(), "check-migrations-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "--quiet", "--initial-branch=main");
  mkdirSync(join(cwd, migrationsDir), { recursive: true });
  writeFileSync(join(cwd, migrationsDir, "001_a.sql"), "CREATE TABLE a (id TEXT);\n");
  writeFileSync(join(cwd, migrationsDir, "002_b.sql"), "CREATE TABLE b (id TEXT);\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "-m", "released");
  git(cwd, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(cwd, "switch", "--quiet", "-c", "feature");
  return cwd;
}

const mutationLines = (cwd) =>
  findMutatedReleasedMigrations(cwd, resolveMigrationBase(cwd, {})).map(
    (line) => line.split(":")[0],
  );

await test("accepts valid single-statement chunks and triggers with nested CASE END", () => {
  // Arrange
  const entries = [
    {
      name: "001_init.sql",
      sql: [
        "CREATE TABLE items (id TEXT PRIMARY KEY);",
        "-- statement-breakpoint",
        "CREATE TRIGGER guard_items BEFORE UPDATE ON items BEGIN",
        "  SELECT CASE WHEN NEW.id = '' THEN RAISE(ABORT, 'empty; END') END;",
        "  UPDATE items SET id = 'x--y' WHERE id = NEW.id;",
        "END;",
        "-- statement-breakpoint",
        "INSERT INTO items VALUES ('a;b'); -- trailing comment; with semicolon",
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
  assert.match(issues[0], /explicit BEGIN\/COMMIT\/END\/ROLLBACK/);
  assert.match(issues[1], /duplicate version 001/);
  assert.match(issues[2], /multiple SQL statements/);
  assert.match(issues[3], /filename must match/);
});

await test("rejects a second trigger, a statement after a trigger, and a statement hidden behind a quoted comment marker", () => {
  // Arrange
  const trigger = (name) => `CREATE TRIGGER ${name} BEFORE DELETE ON a BEGIN SELECT 1; END`;
  const entries = [
    { name: "001_two_triggers.sql", sql: `${trigger("one")};\n${trigger("two")};` },
    { name: "002_unterminated.sql", sql: `${trigger("one")} ${trigger("two")}` },
    { name: "003_trailing.sql", sql: `${trigger("one")};\nCREATE TABLE b (id TEXT);` },
    { name: "004_quoted.sql", sql: "INSERT INTO a VALUES ('a--b'); DROP TABLE a;" },
    { name: "005_open.sql", sql: "CREATE TRIGGER t BEFORE DELETE ON a BEGIN SELECT 1;" },
    { name: "006_no_body.sql", sql: "CREATE TEMP TRIGGER t BEFORE DELETE ON a SELECT 1" },
  ];

  // Act
  const issues = validateMigrationFiles(entries);

  // Assert
  assert.deepEqual(issues, [
    "001_two_triggers.sql (chunk 1): multiple SQL statements in one chunk (separate with -- statement-breakpoint)",
    "002_unterminated.sql (chunk 1): multiple SQL statements in one chunk (separate with -- statement-breakpoint)",
    "003_trailing.sql (chunk 1): multiple SQL statements in one chunk (separate with -- statement-breakpoint)",
    "004_quoted.sql (chunk 1): multiple SQL statements in one chunk (separate with -- statement-breakpoint)",
    "005_open.sql (chunk 1): trigger chunk must end with END",
    "006_no_body.sql (chunk 1): trigger chunk missing BEGIN",
  ]);
});

await test("reports edited and renamed released migrations, but not additions", (t) => {
  // Arrange
  const cwd = branchOffReleasedMigrations001And002(t);
  writeFileSync(join(cwd, migrationsDir, "001_a.sql"), "CREATE TABLE a (id TEXT, x TEXT);\n");
  git(cwd, "commit", "--quiet", "-am", "edit 001");
  renameSync(join(cwd, migrationsDir, "002_b.sql"), join(cwd, migrationsDir, "003_b.sql"));
  writeFileSync(join(cwd, migrationsDir, "004_new.sql"), "CREATE TABLE n (id TEXT);\n");
  git(cwd, "add", "-A");
  git(cwd, "commit", "--quiet", "-m", "rename 002, add 004");

  // Act
  const lines = mutationLines(cwd);

  // Assert
  assert.deepEqual(lines, [`M\t${migrationsDir}/001_a.sql`, `D\t${migrationsDir}/002_b.sql`]);
});

await test("reports a released migration replaced by a symlink in the working tree", (t) => {
  // Arrange
  const cwd = branchOffReleasedMigrations001And002(t);
  rmSync(join(cwd, migrationsDir, "001_a.sql"));
  symlinkSync("002_b.sql", join(cwd, migrationsDir, "001_a.sql"));

  // Act
  const lines = mutationLines(cwd);

  // Assert
  assert.deepEqual(lines, [`T\t${migrationsDir}/001_a.sql`]);
});

await test("an explicit base still compares from the merge base with released history", (t) => {
  // Arrange
  const cwd = branchOffReleasedMigrations001And002(t);
  writeFileSync(join(cwd, migrationsDir, "002_b.sql"), "CREATE TABLE b (id INTEGER);\n");
  git(cwd, "commit", "--quiet", "-am", "edit 002");
  writeFileSync(join(cwd, "README.md"), "later commit\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "-m", "unrelated");
  const mainSha = git(cwd, "rev-parse", "origin/main");

  // Act
  const base = resolveMigrationBase(cwd, { FACTORY_MIGRATION_BASE: mainSha });

  // Assert
  assert.equal(base, mainSha);
  assert.deepEqual(findMutatedReleasedMigrations(cwd, base), [
    `M\t${migrationsDir}/002_b.sql: released SQL migrations must never be modified or deleted`,
  ]);
});

await test("fails instead of skipping when no released baseline resolves", (t) => {
  // Arrange
  const cwd = branchOffReleasedMigrations001And002(t);
  git(cwd, "update-ref", "-d", "refs/remotes/origin/main");

  // Act
  const resolveWithoutBase = () => resolveMigrationBase(cwd, {});

  // Assert
  assert.throws(
    resolveWithoutBase,
    /Cannot compare migrations with released history: origin\/main/,
  );
});

await test("rejects a new migration numbered at or below the newest released one", (t) => {
  // Arrange
  const cwd = branchOffReleasedMigrations001And002(t);
  writeFileSync(join(cwd, migrationsDir, "002_late.sql"), "CREATE TABLE l (id TEXT);\n");
  writeFileSync(join(cwd, migrationsDir, "003_next.sql"), "CREATE TABLE n (id TEXT);\n");

  // Act
  const issues = findLateMigrations(cwd, resolveMigrationBase(cwd, {}));

  // Assert
  assert.deepEqual(issues, [
    "002_late.sql: must be numbered above 002; installations that already ran 002 would skip it",
  ]);
});
