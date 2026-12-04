import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const migrationsRelDir = "apps/backend/src/migrations";
const migrationNamePattern = /^\d{3}_[a-z0-9_]+\.sql$/;
const explicitTransactionPattern =
  /^(?:BEGIN(?:\s+(?:DEFERRED|IMMEDIATE|EXCLUSIVE|TRANSACTION))?|COMMIT|END\s+TRANSACTION|ROLLBACK)\b/i;
const createTriggerPattern = /^CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i;

function stripSqlNoise(chunk) {
  return chunk
    .replace(/--[^\n]*/g, "")
    .replace(/'(?:''|[^'])*'/g, "''")
    .trim();
}

function validateTriggerChunk(clean) {
  const match = /\bEND\s*;?\s*$/i.exec(clean);
  if (!match) return "trigger chunk must end with END";
  const bodyBeforeEnd = clean.slice(0, match.index);
  const openBegins = (bodyBeforeEnd.match(/\bBEGIN\b/gi) ?? []).length;
  if (openBegins === 0) return "trigger chunk missing BEGIN";
  return null;
}

function validateChunk(clean) {
  if (!clean) return null;
  if (explicitTransactionPattern.test(clean)) {
    return "must not contain explicit BEGIN/COMMIT/ROLLBACK statements";
  }
  if (createTriggerPattern.test(clean)) {
    return validateTriggerChunk(clean);
  }
  const withoutTrailingSemicolon = clean.endsWith(";") ? clean.slice(0, -1) : clean;
  if (withoutTrailingSemicolon.includes(";")) {
    return "multiple SQL statements in one chunk (separate with -- statement-breakpoint)";
  }
  return null;
}

export function validateMigrationFiles(entries) {
  const issues = [];
  const seenVersions = new Map();

  for (const { name, sql } of entries) {
    if (!migrationNamePattern.test(name)) {
      issues.push(`${name}: filename must match NNN_snake_case.sql`);
      continue;
    }
    const version = name.slice(0, 3);
    if (seenVersions.has(version)) {
      issues.push(
        `${name}: duplicate version ${version} (already used by ${seenVersions.get(version)})`,
      );
    }
    seenVersions.set(version, name);

    const chunks = sql.split(/^-- statement-breakpoint\s*$/m);
    for (let index = 0; index < chunks.length; index++) {
      const error = validateChunk(stripSqlNoise(chunks[index]));
      if (error) {
        issues.push(`${name} (chunk ${index + 1}): ${error}`);
      }
    }
  }
  return issues;
}

function resolveBaseCommit(cwd) {
  const envBase = process.env.FACTORY_COMMENT_BASE;
  if (envBase && !/^0+$/.test(envBase)) return envBase;
  try {
    return execFileSync("git", ["merge-base", "origin/main", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

export function findMutatedReleasedMigrations(cwd, baseCommit) {
  if (!baseCommit) return [];
  const raw = execFileSync(
    "git",
    ["diff", "--name-status", "--diff-filter=MD", baseCommit, "--", migrationsRelDir],
    { cwd, encoding: "utf8" },
  );
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => `${line}: released SQL migrations must never be modified or deleted`);
}

function loadMigrations(cwd) {
  const dir = join(cwd, migrationsRelDir);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const formatIssues = validateMigrationFiles(loadMigrations(rootDir));
  const mutationIssues = findMutatedReleasedMigrations(rootDir, resolveBaseCommit(rootDir));
  const allIssues = [...formatIssues, ...mutationIssues];
  if (allIssues.length > 0) {
    console.error(`Migration check failed:\n${allIssues.map((line) => `  ${line}`).join("\n")}`);
    process.exit(1);
  }
}
