import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const workflowUrl = new URL("../.github/workflows/google-play-preflight.yml", import.meta.url);

for (const { event, ref, status } of [
  { event: "workflow_dispatch", ref: "refs/heads/main", status: 0 },
  { event: "workflow_dispatch", ref: "refs/heads/feature", status: 1 },
  { event: "workflow_dispatch", ref: "refs/tags/main", status: 1 },
  { event: "pull_request", ref: "refs/pull/42/merge", status: 1 },
  { event: "push", ref: "refs/heads/main", status: 1 },
]) {
  await test(`the dispatch guard returns ${status} for ${event} at ${ref}`, () => {
    // Arrange
    const workflow = parse(readFileSync(workflowUrl, "utf8"));
    const guard = workflow.jobs["require-main"].steps[0].run;

    // Act
    const result = spawnSync("bash", ["-c", guard], {
      env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: event, GITHUB_REF: ref },
      encoding: "utf8",
    });

    // Assert
    assert.equal(result.status, status);
    assert.equal(result.stderr, "");
  });
}

await test("Google credentials are confined to an approved main dispatch at the event SHA", () => {
  // Arrange
  const workflow = parse(readFileSync(workflowUrl, "utf8"));
  const guard = workflow.jobs["require-main"];
  const probe = workflow.jobs.probe;
  const checkout = probe.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  const command = probe.steps.find((step) => step.run?.includes("google-play-preflight.mjs"));

  // Act
  const triggers = Object.keys(workflow.on);
  const credentialSteps = probe.steps.filter((step) => JSON.stringify(step).includes("secrets."));

  // Assert
  assert.deepEqual(triggers, ["workflow_dispatch"]);
  assert.equal(workflow.on.workflow_dispatch, null);
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(Object.keys(workflow.jobs), ["require-main", "probe"]);
  assert.equal(guard.environment, undefined);
  assert.equal(guard["runs-on"], "ubuntu-24.04");
  assert.match(guard.steps[0].run, /"\$GITHUB_EVENT_NAME" != workflow_dispatch/);
  assert.match(guard.steps[0].run, /"\$GITHUB_REF" != refs\/heads\/main/);
  assert.match(guard.steps[0].run, /exit 1/);
  assert.equal(probe.needs, "require-main");
  assert.equal(
    probe.if,
    "${{ github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && needs.require-main.result == 'success' }}",
  );
  assert.equal(probe.environment, "google-play-preflight");
  assert.equal(probe["runs-on"], "ubuntu-24.04");
  assert.equal(probe["timeout-minutes"], 5);
  assert.deepEqual(probe.permissions, { contents: "read" });
  assert.equal(checkout.with.ref, "${{ github.sha }}");
  assert.equal(checkout.with["persist-credentials"], false);
  assert.equal(command.run, "node scripts/google-play-preflight.mjs");
  assert.deepEqual(command.env, {
    GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: "${{ secrets.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON }}",
    GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT: "${{ vars.GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT }}",
    GOOGLE_PLAY_EXPECTED_PROJECT_ID: "${{ vars.GOOGLE_PLAY_EXPECTED_PROJECT_ID }}",
    GOOGLE_PLAY_PACKAGE_NAME: "${{ vars.GOOGLE_PLAY_PACKAGE_NAME }}",
  });
  assert.deepEqual(credentialSteps, [command]);
  assert.equal(probe.steps.length, 3);
  assert.ok(probe.steps.every((step) => !step.uses || /@[a-f0-9]{40}$/.test(step.uses)));
});

await test("the Google preflight neither reuses phone CI nor exposes its environment to it", () => {
  // Arrange
  const phone = readFileSync(
    new URL("../.github/workflows/phone-journeys.yml", import.meta.url),
    "utf8",
  );
  const google = readFileSync(workflowUrl, "utf8");

  // Act
  const googleWorkflow = parse(google);

  // Assert
  assert.doesNotMatch(phone, /google-play-preflight|GOOGLE_PLAY_|secrets:\s*inherit/);
  assert.doesNotMatch(
    google,
    /workflow_call|pull_request|secrets:\s*inherit|id-token:\s*write|contents:\s*write/,
  );
  assert.equal(googleWorkflow.jobs.probe.uses, undefined);
});
