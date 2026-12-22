import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./check-git-attribution.mjs", import.meta.url));
const footer = "🤖 Generated with [Claude Code](https://claude.com/claude-code)";
const trailer = "Co-Authored-By: Claude <noreply@anthropic.com>";
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);

function checkPullRequest(t, { body = "", message = "fix: change", author = "Dev" }) {
  const cwd = mkdtempSync(join(tmpdir(), "git-attribution-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const commit = (name, text) => {
    git("config", "user.name", name);
    git("commit", "--quiet", "--allow-empty", "-m", text);
  };
  git("init", "--quiet");
  git("config", "user.email", "dev@example.com");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", "/dev/null");
  commit("Dev", "chore: base");
  const base = git("rev-parse", "HEAD");
  commit(author, message);
  const event = join(cwd, "event.json");
  writeFileSync(
    event,
    JSON.stringify({
      pull_request: {
        title: "fix: change",
        body,
        user: { login: "dev" },
        base: { sha: base },
        head: { sha: git("rev-parse", "HEAD") },
      },
    }),
  );
  return spawnSync(process.execPath, [script, "--event", event], { cwd, env, encoding: "utf8" });
}

await test("a PR description and its commits may name the agent used", (t) => {
  // Arrange
  const input = { body: footer, message: `fix: change\n\n${footer}` };

  // Act
  const result = checkPullRequest(t, input);

  // Assert
  assert.equal(result.status, 0, result.stderr);
});

for (const { place, input } of [
  { place: "the PR description", input: { body: trailer } },
  { place: "a commit", input: { message: `fix: change\n\n${trailer}` } },
]) {
  await test(`a Co-Authored-By trailer in ${place} is rejected`, (t) => {
    // Act
    const result = checkPullRequest(t, input);

    // Assert
    assert.equal(result.status, 1);
    assert.match(result.stderr, /remove the Co-Authored-By trailer/);
  });
}

await test("a commit authored by an agent is rejected", (t) => {
  // Arrange
  const input = { author: "Claude" };

  // Act
  const result = checkPullRequest(t, input);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /agent author\/committer identity/);
});
