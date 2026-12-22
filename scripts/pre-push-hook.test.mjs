import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const hook = fileURLToPath(new URL("../.vite-hooks/pre-push", import.meta.url));
const zero = "0".repeat(40);

function createRepositoryWithStubbedGate(t) {
  const root = mkdtempSync(join(tmpdir(), "pre-push-hook-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "repository");
  const bin = join(root, "bin");
  mkdirSync(cwd);
  mkdirSync(bin);
  writeFileSync(join(bin, "pnpm"), '#!/bin/sh\necho "gate: $*"\n');
  chmodSync(join(bin, "pnpm"), 0o755);

  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  env.PATH = `${bin}:${process.env.PATH}`;
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const commit = (content) => {
    writeFileSync(join(cwd, "file.txt"), content);
    git("add", "file.txt");
    git("commit", "--quiet", "-m", content);
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet");
  git("config", "user.name", "Dev");
  git("config", "user.email", "dev@example.com");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", "/dev/null");
  const previous = commit("first");
  const head = commit("second");

  const push = (line) =>
    spawnSync("sh", [hook, "origin", "url"], { cwd, env, input: `${line}\n`, encoding: "utf8" });
  return { cwd, previous, head, push };
}

function assertGateRan(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "gate: check\n");
}

function assertRejected(result, reason) {
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, reason);
  assert.equal(result.stdout, "");
}

await test("pushing the checked-out commit from a clean tree runs the gate", (t) => {
  // Arrange
  const { head, push } = createRepositoryWithStubbedGate(t);

  // Act
  const result = push(`refs/heads/topic ${head} refs/heads/topic ${zero}`);

  // Assert
  assertGateRan(result);
});

await test("pushing a commit that is not checked out is rejected before the gate", (t) => {
  // Arrange
  const { previous, push } = createRepositoryWithStubbedGate(t);

  // Act
  const result = push(`refs/heads/topic ${previous} refs/heads/topic ${zero}`);

  // Assert
  assertRejected(result, /Check out that commit before pushing/);
});

await test("pushing with uncommitted tracked changes is rejected before the gate", (t) => {
  // Arrange
  const { cwd, head, push } = createRepositoryWithStubbedGate(t);
  writeFileSync(join(cwd, "file.txt"), "uncommitted");

  // Act
  const result = push(`refs/heads/topic ${head} refs/heads/topic ${zero}`);

  // Assert
  assertRejected(result, /commit, stash, or discard tracked changes/);
});

await test("a push is rejected before the gate when git cannot read the working tree", (t) => {
  // Arrange
  const { cwd, head, push } = createRepositoryWithStubbedGate(t);
  writeFileSync(join(cwd, ".git", "index"), "not an index");

  // Act
  const result = push(`refs/heads/topic ${head} refs/heads/topic ${zero}`);

  // Assert
  assertRejected(result, /index/);
});

await test("deleting a branch runs the gate", (t) => {
  // Arrange
  const { previous, push } = createRepositoryWithStubbedGate(t);

  // Act
  const result = push(`(delete) ${zero} refs/heads/topic ${previous}`);

  // Assert
  assertGateRan(result);
});

await test("pushing a tag on an earlier commit runs the gate", (t) => {
  // Arrange
  const { previous, push } = createRepositoryWithStubbedGate(t);

  // Act
  const result = push(`refs/tags/v1 ${previous} refs/tags/v1 ${zero}`);

  // Assert
  assertGateRan(result);
});
