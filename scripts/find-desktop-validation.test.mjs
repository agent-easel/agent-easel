import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { findDesktopValidation } from "./find-desktop-validation.mjs";
import { enabled } from "./testflight-runner.mjs";
import { runWorkflowCommand } from "./workflow-command.mjs";

const { jobs: checks } = workflow("desktop-checks.yml");

const repository = "owner/factory";
const sha = "a".repeat(40);
const head = "b".repeat(40);
const tested = "c".repeat(40);
const actions = `repos/${repository}/actions`;
const qualityUrl = "https://github.com/owner/factory/actions/runs/1";
const prQualityUrl = "https://github.com/owner/factory/actions/runs/3";
const journeysUrl = "https://github.com/owner/factory/actions/runs/2";

function workflow(name) {
  return parse(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8"));
}

function validationInput({
  testedTree = "same-tree",
  markerConclusion = "success",
  qualityConclusion = "success",
  prQualityRuns = [],
  prQualityMarker = `Full quality gate passed on ${tested}`,
} = {}) {
  const commits = `repos/${repository}/commits`;
  const responses = {
    [`${commits}/${sha}`]: { commit: { tree: { sha: "same-tree" } } },
    [`${commits}/${tested}`]: { commit: { tree: { sha: testedTree } } },
    [`${commits}/${sha}/pulls`]: [
      {
        merged_at: "2026-11-20",
        base: { ref: "main" },
        merge_commit_sha: sha,
        head: { sha: head },
      },
    ],
    [`${actions}/workflows/quality.yml/runs?event=push&branch=main&head_sha=${sha}&per_page=1`]: {
      workflow_runs: [{ conclusion: qualityConclusion, html_url: qualityUrl }],
    },
    [`${actions}/workflows/quality.yml/runs?event=pull_request&head_sha=${head}&per_page=10`]: {
      workflow_runs: prQualityRuns,
    },
    [`${actions}/runs/3/jobs?filter=latest`]: {
      jobs: [
        {
          name: "Quality gate",
          conclusion: "success",
          steps: prQualityMarker ? [{ name: prQualityMarker, conclusion: "success" }] : [],
        },
      ],
    },
    [`${actions}/workflows/ui-journeys.yml/runs?event=pull_request&head_sha=${head}&per_page=1`]: {
      workflow_runs: [{ id: 2, conclusion: "success", html_url: journeysUrl }],
    },
    [`${actions}/runs/2/jobs?filter=latest`]: {
      jobs: [
        {
          name: "Controlled UI journeys",
          conclusion: "success",
          steps: [{ name: `Full UI suite passed on ${tested}`, conclusion: markerConclusion }],
        },
      ],
    },
  };
  return {
    repository,
    sha,
    async read(path) {
      assert.ok(Object.hasOwn(responses, path), `Unexpected GitHub API path ${path}`);
      return responses[path];
    },
  };
}

await test("a desktop build reuses a full suite run on the same tree under a different commit", async () => {
  // Arrange
  const input = validationInput();

  // Act
  const validation = await findDesktopValidation(input);

  // Assert
  assert.deepEqual(validation, { quality: qualityUrl, journeys: journeysUrl });
});

await test("a desktop build requires fresh journeys when the passed PR suite tested a different tree", async () => {
  // Arrange
  const input = validationInput({ testedTree: "old-tree" });

  // Act
  const validation = await findDesktopValidation(input);

  // Assert
  assert.deepEqual(validation, { quality: qualityUrl, journeys: undefined });
});

await test("a desktop build requires fresh journeys when a successful PR check skipped the suite", async () => {
  // Arrange
  const input = validationInput({ markerConclusion: "skipped" });

  // Act
  const validation = await findDesktopValidation(input);

  // Assert
  assert.deepEqual(validation, { quality: qualityUrl, journeys: undefined });
});

await test("a desktop build requires a fresh quality gate while the main push gate is pending", async () => {
  // Arrange
  const input = validationInput({ qualityConclusion: null });

  // Act
  const validation = await findDesktopValidation(input);

  // Assert
  assert.deepEqual(validation, { quality: undefined, journeys: journeysUrl });
});

await test("a desktop build reuses a passing PR quality gate on the same tree while main push is pending", async () => {
  // Arrange
  const input = validationInput({
    qualityConclusion: null,
    prQualityRuns: [
      { id: 99, display_title: "Reuse code gate for PR 1", conclusion: "success", html_url: "x" },
      {
        id: 3,
        display_title: "Full code gate for PR 1",
        conclusion: "success",
        html_url: prQualityUrl,
      },
    ],
  });

  // Act
  const validation = await findDesktopValidation(input);

  // Assert
  assert.deepEqual(validation, { quality: prQualityUrl, journeys: journeysUrl });
});

await test("a desktop build requires a fresh quality gate when the PR quality gate tested a different tree", async () => {
  // Arrange
  const input = validationInput({
    qualityConclusion: null,
    testedTree: "old-tree",
    prQualityRuns: [
      {
        id: 3,
        display_title: "Full code gate for PR 1",
        conclusion: "success",
        html_url: prQualityUrl,
      },
    ],
  });

  // Act
  const validation = await findDesktopValidation(input);

  // Assert
  assert.deepEqual(validation, { quality: undefined, journeys: undefined });
});

await test("a desktop build rejects a PR quality gate without a full-gate marker step", async () => {
  // Arrange
  const input = validationInput({
    qualityConclusion: null,
    prQualityMarker: null,
    prQualityRuns: [
      {
        id: 3,
        display_title: "Full code gate for PR 1",
        conclusion: "success",
        html_url: prQualityUrl,
      },
    ],
  });

  // Act
  const validation = await findDesktopValidation(input);

  // Assert
  assert.deepEqual(validation, { quality: undefined, journeys: journeysUrl });
});

for (const { reused, ran, passes } of [
  { reused: "true", ran: "skipped", passes: true },
  { reused: "false", ran: "success", passes: true },
  { reused: "", ran: "success", passes: true },
  { reused: "false", ran: "skipped", passes: false },
  { reused: "", ran: "skipped", passes: false },
  { reused: "false", ran: "failure", passes: false },
  { reused: "", ran: "cancelled", passes: false },
  { reused: "true", ran: "failure", passes: false },
]) {
  await test(`a desktop suite reused "${reused}" and run "${ran}" ${passes ? "passes" : "fails"} the checks`, () => {
    // Arrange
    const [step] = checks.result.steps;
    const suite = `${reused}/${ran}`;
    const passed = "true/skipped";

    // Act
    const results = [
      { QUALITY: suite, JOURNEYS: passed },
      { QUALITY: passed, JOURNEYS: suite },
    ].map((env) => runWorkflowCommand(step.run, { env }).status);

    // Assert
    assert.deepEqual(Object.keys(step.env), ["QUALITY", "JOURNEYS"]);
    assert.deepEqual(results, Array(2).fill(Number(!passes)));
  });
}

await test("a desktop suite runs on the given commit unless its passing result was found", () => {
  // Arrange
  const ranWhen = (job, find) => enabled(job.if, { needs: { find } });
  const found = { result: "success", outputs: { quality: "true", journeys: "true" } };
  const missing = { result: "success", outputs: {} };

  // Act
  const runs = [checks.quality, checks.journeys].map((job) => [
    ranWhen(job, found),
    ranWhen(job, missing),
  ]);

  // Assert
  assert.deepEqual(runs, Array(2).fill([false, true]));
  assert.equal(checks.quality.steps[0].with.ref, "${{ inputs.sha }}");
  assert.equal(checks.journeys.with.sha, "${{ inputs.sha }}");
});

for (const name of ["beta.yml", "release.yml"]) {
  await test(`${name} builds the commit it checked, and only after the checks pass`, () => {
    // Arrange
    const { jobs } = workflow(name);
    const source = { result: "success", outputs: { build: "true" } };

    // Act
    const builds = ["success", "failure", "cancelled", "skipped"].filter((result) =>
      enabled(jobs["build-macos"].if, { needs: { source, checks: { result } } }),
    );

    // Assert
    assert.deepEqual(builds, ["success"]);
    assert.equal(jobs.checks.uses, "./.github/workflows/desktop-checks.yml");
    assert.equal(jobs.checks.with.sha, jobs["build-macos"].with.sha);
  });
}
