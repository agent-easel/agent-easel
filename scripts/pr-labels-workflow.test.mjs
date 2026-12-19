import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const workflowsDir = new URL("../.github/workflows/", import.meta.url);
const prLabelsUrl = new URL("../.github/workflows/pr-labels.yml", import.meta.url);

await test("PR labels workflow uses pull_request and skips read-only fork or Dependabot runs", () => {
  // Arrange
  const workflow = parse(readFileSync(prLabelsUrl, "utf8"));
  const labelJob = workflow.jobs.label;

  // Act
  const triggers = Object.keys(workflow.on);

  // Assert
  assert.deepEqual(triggers, ["pull_request"]);
  assert.deepEqual(workflow.on.pull_request.types, ["opened", "edited", "reopened", "synchronize"]);
  assert.deepEqual(workflow.permissions, {});
  assert.equal(
    labelJob.if,
    "github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'",
  );
  assert.deepEqual(labelJob.permissions, {
    contents: "read",
    "pull-requests": "write",
  });
  assert.ok(labelJob.steps.every((step) => !step.uses || /@[a-f0-9]{40}$/.test(step.uses)));
});

await test("no workflow uses pull_request_target, which GitHub blocks by default on public repos", () => {
  // Arrange
  const files = readdirSync(workflowsDir).filter(
    (name) => name.endsWith(".yml") || name.endsWith(".yaml"),
  );

  // Act
  const offending = files.filter((name) => {
    const workflow = parse(readFileSync(new URL(name, workflowsDir), "utf8"));
    return Boolean(
      workflow?.on && typeof workflow.on === "object" && "pull_request_target" in workflow.on,
    );
  });

  // Assert
  assert.deepEqual(offending, []);
});
