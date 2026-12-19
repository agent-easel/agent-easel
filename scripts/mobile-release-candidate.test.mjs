import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("..", import.meta.url));
const script = fileURLToPath(new URL("mobile-release-candidate.mjs", import.meta.url));
const sha = "a".repeat(40);

function workflowText(name) {
  return readFileSync(join(root, ".github/workflows", name), "utf8");
}

function workflow(name) {
  return parse(workflowText(name));
}

function dispatchEnv(overrides = {}) {
  return {
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: "refs/heads/main",
    GITHUB_SHA: sha,
    MOBILE_VERSION: "1.4.0",
    PLATFORMS: "both",
    SUPPORTED_DESKTOP_VERSIONS: "1.1.0, 1.2.0-beta.7",
    ...overrides,
  };
}

function recordEnv(overrides = {}) {
  return {
    ...dispatchEnv(),
    GITHUB_REPOSITORY: "owner/agent-easel",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_RUN_ID: "9001",
    GITHUB_RUN_ATTEMPT: "2",
    GITHUB_RUN_NUMBER: "17",
    GITHUB_WORKFLOW_REF: "owner/agent-easel/.github/workflows/mobile-release.yml@refs/heads/main",
    SOURCE_SHA: sha,
    QUALITY_RESULT: "success",
    JOURNEYS_RESULT: "success",
    IOS_PASSED: "true",
    ANDROID_PASSED: "true",
    ...overrides,
  };
}

function readOutputs(path) {
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
}

function readRecord(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
}

function runStep(command, env) {
  const dir = mkdtempSync(join(tmpdir(), "mobile-release-"));
  const output = join(dir, "output");
  const summary = join(dir, "summary");
  const recordPath = join(dir, "candidate.json");
  writeFileSync(output, "");
  writeFileSync(summary, "");
  try {
    const args = command === "record" ? [script, command, recordPath] : [script, command];
    const result = spawnSync(process.execPath, args, {
      encoding: "utf8",
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      outputs: readOutputs(output),
      summary: readFileSync(summary, "utf8"),
      record: readRecord(recordPath),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const dispatch = (env) => runStep("dispatch", dispatchEnv(env));
const record = (env) => runStep("record", recordEnv(env));

const authorizedRecord = {
  schema: "agent-easel/mobile-release-candidate",
  schemaVersion: 1,
  workflowRun: {
    repository: "owner/agent-easel",
    workflowRef: "owner/agent-easel/.github/workflows/mobile-release.yml@refs/heads/main",
    runId: 9001,
    runAttempt: 2,
    runNumber: 17,
    url: "https://github.com/owner/agent-easel/actions/runs/9001/attempts/2",
  },
  ref: "refs/heads/main",
  sha,
  mobileVersion: "1.4.0",
  platforms: ["ios", "android"],
  supportedDesktopVersions: ["1.1.0", "1.2.0-beta.7"],
  checks: {
    quality: "success",
    journeys: { result: "success", platforms: { ios: "success", android: "success" } },
  },
  authorized: true,
  builds: {
    ios: { allocation: null, receipts: [] },
    android: { allocation: null, receipts: [] },
  },
};

await test("a main dispatch freezes the event SHA and resolves both platforms", () => {
  // Act
  const result = dispatch();

  // Assert
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(result.outputs, {
    sha,
    "mobile-version": "1.4.0",
    platforms: '["ios","android"]',
    ios: "true",
    android: "true",
    "supported-desktop-versions": '["1.1.0","1.2.0-beta.7"]',
  });
});

for (const [selection, ios, android] of [
  ["ios", "true", "false"],
  ["android", "false", "true"],
]) {
  await test(`a ${selection} dispatch selects only that platform`, () => {
    // Act
    const result = dispatch({ PLATFORMS: selection });

    // Assert
    assert.equal(result.status, 0, result.stdout);
    assert.deepEqual(
      [result.outputs.platforms, result.outputs.ios, result.outputs.android],
      [JSON.stringify([selection]), ios, android],
    );
  });
}

for (const env of [
  { GITHUB_EVENT_NAME: "push" },
  { GITHUB_EVENT_NAME: "schedule" },
  { GITHUB_EVENT_NAME: "release" },
  { GITHUB_REF: "refs/heads/feature" },
  { GITHUB_REF: "refs/tags/v1.1.0" },
  { GITHUB_REF: "refs/pull/1/merge" },
  { GITHUB_SHA: "main" },
  { GITHUB_SHA: "A".repeat(40) },
  { GITHUB_SHA: undefined },
]) {
  await test(`an untrusted dispatch is rejected: ${JSON.stringify(env)}`, () => {
    // Act
    const result = dispatch(env);

    // Assert
    assert.equal(result.status, 1, result.stdout);
    assert.deepEqual(result.outputs, {});
    assert.match(result.stdout, /::error::(Mobile Release accepts|The dispatch event)/);
  });
}

const invalidInputs = [
  ...[
    "",
    "1",
    "1.4",
    "01.4.0",
    "1.04.0",
    "1.4.0-beta.1",
    "v1.4.0",
    "1.4.0\nsha=evil",
    "0.0.0",
    "100000.0.0",
  ].map((value) => ({ input: "mobile-version", variable: "MOBILE_VERSION", value })),
  ...["", "IOS", "ios,android", "web", "both "].map((value) => ({
    input: "platforms",
    variable: "PLATFORMS",
    value,
  })),
  ...[
    "",
    " , ",
    "1.1",
    "1.1.0,,1.2.0",
    "1.1.0, 1.1.0",
    "1.2.0-rc.1",
    "1.2.0-beta.0",
    "latest",
    "1.1.0\n::add-mask::x",
    Array.from({ length: 33 }, (_, index) => `1.${index}.0`).join(","),
  ].map((value) => ({
    input: "supported-desktop-versions",
    variable: "SUPPORTED_DESKTOP_VERSIONS",
    value,
  })),
  ...[
    "ios",
    "ios=",
    "ios=-1",
    "ios=1.5",
    "ios=041",
    "web=3",
    "IOS=3",
    "ios=1,ios=2",
    "ios=1;android=2",
    "ios=2100000001",
    "ios=1,",
    "ios=1\nandroid=2",
  ].map((value) => ({
    input: "simulated-store-build-numbers",
    variable: "STORE_BUILD_NUMBERS",
    value,
  })),
];

for (const { input, variable, value } of invalidInputs) {
  await test(`${input} ${JSON.stringify(value)} is rejected before validation`, () => {
    // Act
    const result = dispatch({ [variable]: value });

    // Assert
    assert.equal(result.status, 1, result.stdout);
    assert.deepEqual(result.outputs, {});
    assert.match(result.stdout, new RegExp(`::error::${input}`));
  });
}

for (const value of ["", "  ", "ios=41", "android=0", " ios=41 , android=2100000000 "]) {
  await test(`simulated-store-build-numbers ${JSON.stringify(value)} is accepted`, () => {
    // Act
    const result = dispatch({ STORE_BUILD_NUMBERS: value });

    // Assert
    assert.equal(result.status, 0, result.stdout);
  });
}

await test("rejections never echo the raw input into workflow commands or the summary", () => {
  // Act
  const result = dispatch({
    MOBILE_VERSION: "::stop-commands::x",
    SUPPORTED_DESKTOP_VERSIONS: "%0A::add-mask::y",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout + result.summary, /stop-commands|add-mask|%0A/);
});

await test("explicit success of Quality and both journeys authorizes a versioned record", () => {
  // Act
  const result = record();

  // Assert
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(result.record, authorizedRecord);
  assert.equal(result.outputs.authorized, "true");
  assert.deepEqual(JSON.parse(result.outputs.record), authorizedRecord);
  assert.match(result.summary, /Mobile release candidate 1\.4\.0/);
  assert.match(result.summary, new RegExp(sha));
  assert.match(result.summary, /Authorized for a later stage: yes/);
});

await test("a single-platform record requires and records only that platform", () => {
  // Act
  const result = record({ PLATFORMS: "android", IOS_PASSED: "" });

  // Assert
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(result.record.platforms, ["android"]);
  assert.deepEqual(result.record.checks.journeys.platforms, { android: "success" });
  assert.deepEqual(Object.keys(result.record.builds), ["android"]);
  assert.equal(result.record.authorized, true);
});

const unsuccessfulChecks = [
  {
    label: "failed Quality",
    env: { QUALITY_RESULT: "failure" },
    checks: ["failure", "success", "success"],
  },
  {
    label: "skipped Quality",
    env: { QUALITY_RESULT: "skipped" },
    checks: ["skipped", "success", "success"],
  },
  {
    label: "cancelled Quality",
    env: { QUALITY_RESULT: "cancelled" },
    checks: ["cancelled", "success", "success"],
  },
  {
    label: "missing Quality",
    env: { QUALITY_RESULT: "" },
    checks: ["missing", "success", "success"],
  },
  {
    label: "unknown Quality result",
    env: { QUALITY_RESULT: "neutral" },
    checks: ["missing", "success", "success"],
  },
  {
    label: "failed journeys",
    env: { JOURNEYS_RESULT: "failure", IOS_PASSED: "" },
    checks: ["success", "failure", "failure"],
  },
  {
    label: "skipped journeys",
    env: { JOURNEYS_RESULT: "skipped", IOS_PASSED: "" },
    checks: ["success", "skipped", "skipped"],
  },
  {
    label: "cancelled journeys",
    env: { JOURNEYS_RESULT: "cancelled", IOS_PASSED: "" },
    checks: ["success", "cancelled", "cancelled"],
  },
  {
    label: "a selected platform that skipped inside passing journeys",
    env: { IOS_PASSED: "" },
    checks: ["success", "success", "missing"],
  },
  {
    label: "a malformed platform report",
    env: { IOS_PASSED: "yes" },
    checks: ["success", "success", "missing"],
  },
  {
    label: "one passing platform while the other failed",
    env: { JOURNEYS_RESULT: "failure" },
    checks: ["success", "failure", "success"],
  },
];

for (const { label, env, checks } of unsuccessfulChecks) {
  await test(`${label} fails closed`, () => {
    // Act
    const result = record(env);

    // Assert
    assert.equal(result.status, 0, result.stdout);
    assert.equal(result.outputs.authorized, "false");
    assert.equal(result.record.authorized, false);
    assert.deepEqual(
      [
        result.record.checks.quality,
        result.record.checks.journeys.result,
        result.record.checks.journeys.platforms.ios,
      ],
      checks,
    );
    assert.match(result.summary, /Authorized for a later stage: no/);
  });
}

for (const env of [
  { SOURCE_SHA: "b".repeat(40) },
  { SOURCE_SHA: "" },
  { GITHUB_REF: "refs/heads/feature" },
  { MOBILE_VERSION: "1.4" },
  { GITHUB_RUN_ID: "abc" },
  { GITHUB_RUN_ATTEMPT: "0" },
  { GITHUB_SERVER_URL: "https://example.com" },
  { GITHUB_WORKFLOW_REF: "other/repo/.github/workflows/mobile-release.yml@refs/heads/main" },
]) {
  await test(`no record is written for a changed source: ${JSON.stringify(env)}`, () => {
    // Act
    const result = record(env);

    // Assert
    assert.equal(result.status, 1, result.stdout);
    assert.equal(result.record, undefined);
    assert.deepEqual(result.outputs, {});
  });
}

await test("Mobile Release runs only on manual dispatch with validated inputs", () => {
  // Act
  const mobile = workflow("mobile-release.yml");

  // Assert
  assert.deepEqual(Object.keys(mobile.on), ["workflow_dispatch"]);
  assert.deepEqual(Object.keys(mobile.on.workflow_dispatch.inputs).sort(), [
    "allocate",
    "mobile-version",
    "platforms",
    "simulated-store-build-numbers",
    "supported-desktop-versions",
    "testflight",
  ]);
  assert.deepEqual(mobile.on.workflow_dispatch.inputs.platforms.options, [
    "both",
    "ios",
    "android",
  ]);
  assert.equal(mobile.on.workflow_dispatch.inputs.platforms.default, "both");
});

await test("desktop releases and nightly betas never start or call Mobile Release", () => {
  // Act
  const desktop = ["beta.yml", "release.yml", "desktop-build.yml"].map(workflowText).join("\n");

  // Assert
  assert.doesNotMatch(desktop, /mobile-release/);
});

function stepsOf(jobs) {
  return Object.entries(jobs).flatMap(([id, job]) =>
    (job.steps ?? []).map((step) => ({ id, step })),
  );
}

await test("Mobile Release validation is credential-free and reads inputs only through env", () => {
  // Arrange
  const mobile = workflow("mobile-release.yml");
  const { allocate, history, testflight, ...validation } = mobile.jobs;
  const steps = stepsOf(mobile.jobs);

  // Act
  const permissions = Object.values(validation).map((job) => job.permissions);
  const gated = Object.values(validation).filter((job) => job.environment !== undefined);
  const interpolatedRuns = steps.filter(({ step }) => /\$\{\{/.test(step.run ?? ""));
  const unpinned = steps.filter(
    ({ step }) => step.uses && !step.uses.startsWith("./") && !/@[0-9a-f]{40}$/.test(step.uses),
  );
  const credentialedCheckouts = steps.filter(
    ({ step }) =>
      step.uses?.startsWith("actions/checkout@") && step.with["persist-credentials"] !== false,
  );

  // Assert
  assert.deepEqual(mobile.permissions, {});
  assert.deepEqual(
    new Set(permissions.map((value) => JSON.stringify(value))),
    new Set(['{"contents":"read"}']),
  );
  assert.deepEqual(interpolatedRuns, []);
  assert.deepEqual(unpinned, []);
  assert.deepEqual(credentialedCheckouts, []);
  assert.deepEqual(gated, []);
  assert.deepEqual(
    [allocate, history, testflight].map((job) => job?.environment),
    ["mobile-release", "ios-testflight", "ios-testflight"],
  );
  assert.doesNotMatch(JSON.stringify(validation), /secrets\./);
});

await test("candidate Quality installs Bun the way Quality does before installing and checking", () => {
  // Arrange
  const candidateSteps = workflow("mobile-release.yml").jobs.quality.steps;
  const qualitySteps = workflow("quality.yml").jobs.static.steps;

  // Act
  const bunSetup = (steps) =>
    steps.findIndex((step) => step.uses?.startsWith("oven-sh/setup-bun@"));
  const runIndex = (steps, command) => steps.findIndex((step) => step.run === command);
  const bun = bunSetup(candidateSteps);

  // Assert
  assert.equal(candidateSteps[bun]?.uses, qualitySteps[bunSetup(qualitySteps)].uses);
  assert.match(candidateSteps[bun].uses, /@[0-9a-f]{40}$/);
  assert.ok(bun < runIndex(candidateSteps, "pnpm install --frozen-lockfile"));
  assert.ok(bun < runIndex(candidateSteps, "pnpm check"));
});

await test("Mobile Release checks the frozen SHA and records actual job results", () => {
  // Arrange
  const { jobs } = workflow("mobile-release.yml");

  // Act
  const recordStep = jobs.candidate.steps.find((step) => step.id === "record");

  // Assert
  assert.equal(jobs.source.if, undefined);
  assert.equal(jobs.source.outputs.sha, "${{ steps.dispatch.outputs.sha }}");
  assert.equal(jobs.quality.needs, "source");
  assert.equal(jobs.quality.steps[0].with.ref, "${{ needs.source.outputs.sha }}");
  assert.equal(jobs.journeys.uses, "./.github/workflows/phone-journeys.yml");
  assert.deepEqual(jobs.journeys.with, {
    sha: "${{ needs.source.outputs.sha }}",
    ios: "${{ needs.source.outputs.ios == 'true' }}",
    android: "${{ needs.source.outputs.android == 'true' }}",
  });
  assert.deepEqual(jobs.candidate.needs, ["source", "quality", "journeys"]);
  assert.equal(jobs.candidate.if, "${{ !cancelled() && needs.source.result == 'success' }}");
  assert.equal(jobs.candidate.steps[0].with.ref, "${{ needs.source.outputs.sha }}");
  assert.deepEqual(
    [
      recordStep.env.SOURCE_SHA,
      recordStep.env.QUALITY_RESULT,
      recordStep.env.JOURNEYS_RESULT,
      recordStep.env.IOS_PASSED,
      recordStep.env.ANDROID_PASSED,
    ],
    [
      "${{ needs.source.outputs.sha }}",
      "${{ needs.quality.result }}",
      "${{ needs.journeys.result }}",
      "${{ needs.journeys.outputs.ios-passed }}",
      "${{ needs.journeys.outputs.android-passed }}",
    ],
  );
  assert.deepEqual(jobs.candidate.outputs, {
    authorized: "${{ steps.record.outputs.authorized }}",
    record: "${{ steps.record.outputs.record }}",
  });
  assert.equal(jobs.candidate.steps.at(-1).if, "steps.record.outputs.authorized != 'true'");
});

for (const platform of ["ios", "android"]) {
  await test(`phone journeys default ${platform} on and report its own success`, () => {
    // Arrange
    const phone = workflow("phone-journeys.yml");
    const job = phone.jobs[platform];

    // Act
    const result = phone.jobs.result;

    // Assert
    const input = phone.on.workflow_call.inputs[platform];
    assert.deepEqual([input.type, input.default, input.required], ["boolean", true, false]);
    assert.equal(
      phone.on.workflow_call.outputs[`${platform}-passed`].value,
      `\${{ jobs.result.outputs.${platform}-passed }}`,
    );
    assert.equal(job.if, `inputs.${platform}`);
    assert.deepEqual(result.needs, ["ios", "android"]);
    assert.equal(
      result.outputs[`${platform}-passed`],
      `\${{ needs.${platform}.result == 'success' && 'true' || '' }}`,
    );
  });
}

await test("PR checks require only selection and the selected Chromium suite", () => {
  // Act
  const { jobs } = workflow("ui-journeys.yml");

  // Assert
  assert.deepEqual(Object.keys(jobs), ["select", "journeys", "result"]);
  assert.deepEqual(jobs.select.outputs, { run: "${{ steps.select.outputs.run }}" });
  assert.equal(jobs.journeys.uses, "./.github/workflows/run-ui-journeys.yml");
  assert.equal(jobs.journeys.if, "needs.select.outputs.run == 'true'");
  assert.equal(jobs.result.name, "Controlled UI journeys");
  assert.deepEqual(jobs.result.needs, ["select", "journeys"]);
  assert.equal(jobs.result.if, "always()");
  assert.equal(jobs.result.steps.at(-1).if, "needs.journeys.result == 'success'");
});

await test("the PR quality gate runs mobile unit tests without a device", () => {
  // Arrange
  const { jobs } = workflow("quality.yml");

  // Act
  const commands = jobs["build-and-unit"].steps.map((step) => step.run).join("\n");

  // Assert
  assert.match(commands, /--filter @agent-easel\/mobile\b.* test\b/);
  assert.doesNotMatch(commands, /test:e2e|phone-journeys/);
});

for (const [select, run, result, passes] of [
  ["success", "false", "skipped", true],
  ["success", "true", "success", true],
  ["success", "true", "failure", false],
  ["success", "true", "cancelled", false],
  ["success", "true", "skipped", false],
  ["success", "false", "success", false],
  ["success", "", "skipped", false],
  ["failure", "false", "skipped", false],
]) {
  await test(`the PR Chromium gate handles ${select}/${run}/${result}`, () => {
    // Arrange
    const step = workflow("ui-journeys.yml").jobs.result.steps[0];

    // Act
    const check = spawnSync("bash", ["-e", "-c", step.run], {
      env: { SELECT_RESULT: select, RUN_JOURNEYS: run, JOURNEYS_RESULT: result },
    });

    // Assert
    assert.equal(check.status, Number(!passes), check.stderr.toString());
  });
}

await test("manual Phone E2E tests only the event SHA on dispatch or when its PR label is added", () => {
  // Arrange
  const manual = workflow("phone-e2e.yml");

  // Act
  const job = manual.jobs.phone;

  // Assert
  assert.deepEqual(Object.keys(manual.on).sort(), ["pull_request", "workflow_dispatch"]);
  assert.deepEqual(manual.on.pull_request, { types: ["labeled"] });
  assert.deepEqual(manual.on.workflow_dispatch.inputs.platforms.options, [
    "both",
    "ios",
    "android",
  ]);
  assert.equal(manual.on.workflow_dispatch.inputs.platforms.default, "both");
  assert.equal(
    job.if,
    "github.event_name == 'workflow_dispatch' || github.event.label.name == 'run-phone-e2e'",
  );
  assert.deepEqual(manual.permissions, { contents: "read" });
  assert.equal(job.secrets, undefined);
  assert.equal(job.uses, "./.github/workflows/phone-journeys.yml");
  assert.deepEqual(job.with, {
    sha: "${{ github.sha }}",
    "use-cache": true,
    ios: "${{ github.event_name == 'pull_request' || inputs.platforms == 'both' || inputs.platforms == 'ios' }}",
    android:
      "${{ github.event_name == 'pull_request' || inputs.platforms == 'both' || inputs.platforms == 'android' }}",
  });
});
