import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runWorkflowCommand } from "./workflow-command.mjs";

await test("a workflow command keeps its PATH when the home directory has a .bashrc", (t) => {
  // Arrange
  const home = mkdtempSync(join(tmpdir(), "workflow-command-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(join(home, ".bashrc"), 'export PATH="/from-bashrc:$PATH"\n');
  const path = `/stubs:${process.env.PATH}`;

  // Act
  const result = runWorkflowCommand('printf %s "$PATH"', {
    encoding: "utf8",
    env: { HOME: home, PATH: path },
  });

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, path);
});
