import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const migrationsRelDir = "apps/backend/src/migrations";
const migrationNamePattern = /^\d{3}_[a-z0-9_]+\.sql$/;
const transactionKeywords = new Set(["BEGIN", "COMMIT", "END", "ROLLBACK"]);
const quoteClosers = { "'": "'", '"': '"', "`": "`", "[": "]" };
const commentOrQuotedTextPattern =
  /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'?|"(?:[^"]|"")*"?|`(?:[^`]|``)*`?|\[[^\]]*\]?/g;

function blankCommentsAndQuotedText(sql) {
  return sql.replace(commentOrQuotedTextPattern, (match) =>
    match[0] in quoteClosers ? `${match[0]}${quoteClosers[match[0]]}` : " ",
  );
}

function isTriggerStart(words) {
  const [first, second, third] = words;
  if (first !== "CREATE") return false;
  return (
    second === "TRIGGER" || ((second === "TEMP" || second === "TEMPORARY") && third === "TRIGGER")
  );
}

function trackTriggerBody(statement, word) {
  if (word === "CASE") statement.caseDepth++;
  else if (word === "END" && statement.caseDepth > 0) statement.caseDepth--;
  else if (word === "BEGIN" && !statement.opened) {
    statement.opened = true;
    statement.inBody = true;
  } else if (word === "END" && statement.inBody) {
    statement.inBody = false;
    statement.closed = true;
  }
}

function addWord(statement, word) {
  statement.words.push(word);
  if (statement.words.length <= 3 && isTriggerStart(statement.words)) statement.trigger = true;
  if (statement.trigger) trackTriggerBody(statement, word);
}

function splitStatementsKeepingTriggerBodies(sql) {
  const statements = [];
  let current = null;
  for (const [token] of blankCommentsAndQuotedText(sql).matchAll(/[A-Za-z_][A-Za-z0-9_$]*|;/g)) {
    if (token === ";") {
      if (!current?.inBody) current = null;
      continue;
    }
    if (!current || current.closed) {
      current = { words: [], trigger: false, caseDepth: 0, opened: false, closed: false };
      statements.push(current);
    }
    addWord(current, token.toUpperCase());
  }
  return statements;
}

function validateChunk(sql) {
  const statements = splitStatementsKeepingTriggerBodies(sql);
  if (statements.some((statement) => transactionKeywords.has(statement.words[0]))) {
    return "must not contain explicit BEGIN/COMMIT/END/ROLLBACK statements";
  }
  if (statements.length > 1) {
    return "multiple SQL statements in one chunk (separate with -- statement-breakpoint)";
  }
  const [statement] = statements;
  if (statement?.trigger && !statement.opened) return "trigger chunk missing BEGIN";
  if (statement?.trigger && !statement.closed) return "trigger chunk must end with END";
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
      const error = validateChunk(chunks[index]);
      if (error) {
        issues.push(`${name} (chunk ${index + 1}): ${error}`);
      }
    }
  }
  return issues;
}

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function resolveMigrationBase(cwd, env = process.env) {
  const explicit = env.FACTORY_MIGRATION_BASE;
  const ref = explicit && !/^0+$/.test(explicit) ? explicit : "origin/main";
  const source = ref === explicit ? `FACTORY_MIGRATION_BASE=${explicit}` : "origin/main";
  try {
    return git(cwd, ["merge-base", ref, "HEAD"]);
  } catch {
    throw new Error(
      `Cannot compare migrations with released history: ${source} has no merge base with HEAD. ` +
        "Fetch main (git fetch origin main) or set FACTORY_MIGRATION_BASE to a released commit.",
    );
  }
}

export function findMutatedReleasedMigrations(cwd, baseCommit) {
  const raw = git(cwd, [
    "diff",
    "--name-status",
    "--no-renames",
    "--diff-filter=a",
    baseCommit,
    "--",
    migrationsRelDir,
  ]);
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => `${line}: released SQL migrations must never be modified or deleted`);
}

export function findLateMigrations(cwd, baseCommit) {
  const released = new Set(
    git(cwd, ["ls-tree", "--name-only", baseCommit, "--", `${migrationsRelDir}/`])
      .split("\n")
      .map((path) => path.slice(migrationsRelDir.length + 1)),
  );
  const newest = [...released].sort().at(-1).slice(0, 3);
  return loadMigrations(cwd)
    .filter(({ name }) => !released.has(name) && name.slice(0, 3) <= newest)
    .map(
      ({ name }) =>
        `${name}: must be numbered above ${newest}; installations that already ran ${newest} would skip it`,
    );
}

function loadMigrations(cwd) {
  const dir = join(cwd, migrationsRelDir);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));
}

if (import.meta.main) {
  try {
    const formatIssues = validateMigrationFiles(loadMigrations(rootDir));
    const base = resolveMigrationBase(rootDir);
    const allIssues = [
      ...formatIssues,
      ...findMutatedReleasedMigrations(rootDir, base),
      ...findLateMigrations(rootDir, base),
    ];
    if (allIssues.length > 0) {
      console.error(`Migration check failed:\n${allIssues.map((line) => `  ${line}`).join("\n")}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(
      `Migration check failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
