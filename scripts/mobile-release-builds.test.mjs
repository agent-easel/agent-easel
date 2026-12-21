import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import {
  STATE_REF,
  allocateBuilds,
  gitStateStore,
  reconcileDelivery,
  recordReceipt,
  verifyApproval,
} from "./mobile-release-builds.mjs";
import { enabled, envFor, runDelivery } from "./testflight-runner.mjs";
import { HISTORY_SCHEMA, parseStoreHistory } from "./testflight-history.mjs";

const script = fileURLToPath(new URL("mobile-release-builds.mjs", import.meta.url));
const workflowPath = fileURLToPath(
  new URL("../.github/workflows/mobile-release.yml", import.meta.url),
);
const sha = "a".repeat(40);
const repository = "owner/agent-easel";
const environment = "mobile-release";
const scratch = mkdtempSync(join(tmpdir(), "mobile-release-builds-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

let scratchCount = 0;
function scratchDir() {
  const dir = join(scratch, String(scratchCount++));
  execFileSync("mkdir", ["-p", dir]);
  return dir;
}

function disposableRemote() {
  const remote = join(scratchDir(), "state.git");
  execFileSync("git", ["init", "--bare", "-q", remote]);
  return remote;
}

function remoteGit(remote, ...args) {
  return execFileSync("git", ["--git-dir", remote, ...args], { encoding: "utf8" });
}

function hasState(remote) {
  return remoteGit(remote, "for-each-ref", STATE_REF).trim() !== "";
}

function stateOf(remote) {
  return JSON.parse(remoteGit(remote, "show", `${STATE_REF}:mobile-release.json`));
}

function history(remote) {
  return remoteGit(remote, "log", "--format=%s", STATE_REF).trim().split("\n").reverse();
}

function candidate({ runId = 9001, runAttempt = 1, platforms = ["ios", "android"], ...rest } = {}) {
  return {
    schema: "agent-easel/mobile-release-candidate",
    schemaVersion: 1,
    workflowRun: {
      repository,
      workflowRef: `${repository}/.github/workflows/mobile-release.yml@refs/heads/main`,
      runId,
      runAttempt,
      runNumber: 17,
      url: `https://github.com/${repository}/actions/runs/${runId}/attempts/${runAttempt}`,
    },
    ref: "refs/heads/main",
    sha,
    mobileVersion: "1.4.0",
    platforms,
    supportedDesktopVersions: ["1.1.0"],
    checks: {
      quality: "success",
      journeys: {
        result: "success",
        platforms: Object.fromEntries(platforms.map((platform) => [platform, "success"])),
      },
    },
    authorized: true,
    builds: Object.fromEntries(
      platforms.map((platform) => [platform, { allocation: null, receipts: [] }]),
    ),
    ...rest,
  };
}

function storeHistory(builds = []) {
  return {
    schema: HISTORY_SCHEMA,
    schemaVersion: 1,
    bundleId: "app.agenteasel.mobile",
    group: { id: "group-1", name: "AgentEasel Internal", internal: true, automatic: true },
    builds: builds.map((build) => ({
      id: `asc-${build.buildNumber}`,
      version: "1.4.0",
      state: "VALID",
      expired: false,
      inGroup: true,
      internalState: "IN_BETA_TESTING",
      ...build,
    })),
  };
}

async function withStore(remote, action, env) {
  const store = gitStateStore({ remote, env });
  try {
    return await action(store);
  } finally {
    store.close();
  }
}

function allocate(remote, options = {}) {
  return withStore(remote, (store) =>
    allocateBuilds({
      store,
      candidate: options.candidate ?? candidate(),
      runAttempt: options.runAttempt ?? 1,
      storeBuildNumbers: options.storeBuildNumbers ?? {},
      approvedBy: ["reviewer"],
    }),
  );
}

function receipt(remote, { runId = 9001, runAttempt = 1, platform = "ios", ...fields }) {
  return withStore(remote, (store) =>
    recordReceipt({ store, runId, runAttempt, platform, receipt: fields }),
  );
}

const checksum = (digit) => digit.repeat(64);
const buildNumbers = (record) =>
  Object.fromEntries(
    Object.entries(record.builds).map(([platform, build]) => [
      platform,
      build.allocation?.buildNumber,
    ]),
  );

async function recordAll(remote, receipts) {
  for (const fields of receipts) await receipt(remote, fields);
}

const allocationsOf = (results, platform) =>
  results
    .map((result) => result.record.builds[platform]?.allocation)
    .filter((allocation) => allocation !== undefined);

const concurrentRuns = Array.from({ length: 10 }, (_, index) => ({
  runId: 9100 + index,
  platforms: index % 3 === 0 ? ["ios"] : ["ios", "android"],
}));

function readThenYield(store, competitor) {
  let started;
  return {
    store: {
      async read() {
        const snapshot = await store.read();
        started ??= competitor();
        await started;
        return snapshot;
      },
      write: (...args) => store.write(...args),
    },
    competitor: () => started,
  };
}

await test("a first allocation starts each platform after the store's highest build", async () => {
  // Arrange
  const remote = disposableRemote();

  // Act
  const result = await allocate(remote, { storeBuildNumbers: { ios: 41 } });

  // Assert
  assert.deepEqual(buildNumbers(result.record), { ios: 42, android: 1 });
  assert.deepEqual(result.outcomes, {
    ios: { outcome: "allocated", buildNumber: 42 },
    android: { outcome: "allocated", buildNumber: 1 },
  });
  assert.deepEqual(result.record.builds.ios.allocation, {
    buildNumber: 42,
    runAttempt: 1,
    previousBuildNumber: 0,
    storeBuildNumber: 41,
    approvedBy: ["reviewer"],
  });
  assert.deepEqual(stateOf(remote).buildNumbers, { ios: 42, android: 1 });
  assert.deepEqual(stateOf(remote).candidates["9001"], result.record);
  assert.equal(history(remote).length, 1);
});

await test("each state commit disables Vercel deployments at the landing project root", async () => {
  // Arrange
  const remote = disposableRemote();
  const configPath = "apps/landing/vercel.json";
  const landing = JSON.parse(readFileSync(new URL(`../${configPath}`, import.meta.url), "utf8"));
  const config = (ref) => JSON.parse(remoteGit(remote, "show", `${ref}:${configPath}`));

  // Act
  await allocate(remote);
  await allocate(remote, { candidate: candidate({ runId: 9002 }) });

  // Assert
  assert.equal(landing.git.deploymentEnabled, false);
  assert.deepEqual(config(STATE_REF), { git: landing.git });
  assert.deepEqual(config(`${STATE_REF}^`), config(STATE_REF));
  assert.deepEqual(stateOf(remote).buildNumbers, { ios: 2, android: 2 });
});

await test("a retry with nothing to reconcile keeps its numbers and writes nothing", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote, { storeBuildNumbers: { ios: 41 } });

  // Act
  const retry = await allocate(remote, {
    candidate: candidate({ runAttempt: 2 }),
    runAttempt: 2,
    storeBuildNumbers: { ios: 41 },
  });

  // Assert
  assert.deepEqual(buildNumbers(retry.record), { ios: 42, android: 1 });
  assert.deepEqual(retry.outcomes, {
    ios: { outcome: "reused", buildNumber: 42 },
    android: { outcome: "reused", buildNumber: 1 },
  });
  assert.equal(retry.changed, false);
  assert.equal(history(remote).length, 1);
});

await test("separate runs get increasing numbers and a lower store mark never lowers them", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote, { storeBuildNumbers: { android: 100 } });

  // Act
  const next = await allocate(remote, {
    candidate: candidate({ runId: 9002 }),
    storeBuildNumbers: { ios: 0, android: 7 },
  });

  // Assert
  assert.deepEqual(buildNumbers(next.record), { ios: 2, android: 102 });
  assert.equal(next.record.builds.android.allocation.previousBuildNumber, 101);
  assert.deepEqual(stateOf(remote).buildNumbers, { ios: 2, android: 102 });
});

await test("concurrent allocations never duplicate or lower a platform's numbers", async () => {
  // Arrange
  const remote = disposableRemote();

  // Act
  const results = await Promise.all(
    concurrentRuns.map(({ runId, platforms }) =>
      allocate(remote, {
        candidate: candidate({ runId, platforms }),
        storeBuildNumbers: { android: 50 },
      }),
    ),
  );

  // Assert
  const state = stateOf(remote);
  const ios = allocationsOf(results, "ios");
  const android = allocationsOf(results, "android");
  assert.deepEqual(
    ios.map((allocation) => allocation.buildNumber).toSorted((a, b) => a - b),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
  assert.deepEqual(
    android.map((allocation) => allocation.buildNumber).toSorted((a, b) => a - b),
    [51, 52, 53, 54, 55, 56],
  );
  assert.ok(
    [...ios, ...android].every(
      (allocation) => allocation.previousBuildNumber < allocation.buildNumber,
    ),
  );
  assert.deepEqual(state.buildNumbers, { ios: 10, android: 56 });
  assert.deepEqual(
    Object.keys(state.candidates).sort(),
    concurrentRuns.map(({ runId }) => String(runId)),
  );
  assert.deepEqual(
    results.map((result) => state.candidates[result.record.workflowRun.runId]),
    results.map((result) => result.record),
  );
  assert.equal(history(remote).length, 10);
});

await test("a writer whose read went stale re-reads instead of overwriting the newer state", async () => {
  // Arrange
  const remote = disposableRemote();
  const slow = gitStateStore({ remote });
  const interleaving = readThenYield(slow, () =>
    allocate(remote, { candidate: candidate({ runId: 9002 }) }),
  );

  // Act
  const late = await allocateBuilds({
    store: interleaving.store,
    candidate: candidate(),
    runAttempt: 1,
    storeBuildNumbers: {},
    approvedBy: ["reviewer"],
  }).finally(() => slow.close());

  // Assert
  const first = await interleaving.competitor();
  assert.deepEqual(buildNumbers(first.record), { ios: 1, android: 1 });
  assert.deepEqual(buildNumbers(late.record), { ios: 2, android: 2 });
  assert.deepEqual(Object.keys(stateOf(remote).candidates), ["9001", "9002"]);
  assert.deepEqual(stateOf(remote).buildNumbers, { ios: 2, android: 2 });
  assert.equal(history(remote).length, 2);
});

await test("a Git command that exits before reading its input reports Git's own error", async () => {
  // Arrange
  const remote = disposableRemote();
  const bin = scratchDir();
  const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh\nif [ "$3" = hash-object ]; then echo "fatal: object store unavailable" >&2; exit 128; fi\nexec "${realGit}" "$@"\n`,
  );
  chmodSync(join(bin, "git"), 0o755);
  const store = gitStateStore({ remote, env: { PATH: `${bin}:${process.env.PATH}` } });
  const oversized = { padding: "x".repeat(4 * 1024 * 1024) };

  // Act
  const write = store.write(null, oversized, "Write a state larger than the pipe buffer");

  // Assert
  await assert.rejects(write, /git hash-object failed: fatal: object store unavailable/);
  await new Promise((resolve) => setTimeout(resolve, 50));
  store.close();
  assert.equal(hasState(remote), false);
});

await test("receipts are appended for the current allocation, and a repeat is a no-op", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);

  // Act
  const uploaded = await receipt(remote, {
    runAttempt: 2,
    kind: "uploaded",
    buildNumber: 1,
    artifactSha256: checksum("1"),
    symbols: ["dsym:ios-1"],
  });
  const repeat = await receipt(remote, {
    runAttempt: 3,
    kind: "uploaded",
    buildNumber: 1,
    artifactSha256: checksum("1"),
    symbols: ["dsym:ios-1"],
  });
  const accepted = await receipt(remote, {
    runAttempt: 3,
    kind: "accepted",
    buildNumber: 1,
    storeId: "asc-build-77",
  });

  // Assert
  assert.equal(uploaded.changed, true);
  assert.equal(repeat.changed, false);
  assert.deepEqual(accepted.record.builds.ios.receipts, [
    {
      kind: "uploaded",
      buildNumber: 1,
      runAttempt: 2,
      artifactSha256: checksum("1"),
      symbols: ["dsym:ios-1"],
      storeId: null,
    },
    { kind: "accepted", buildNumber: 1, runAttempt: 3, storeId: "asc-build-77" },
  ]);
  assert.deepEqual(stateOf(remote).candidates["9001"].builds.ios, accepted.record.builds.ios);
  assert.deepEqual(stateOf(remote).candidates["9001"].builds.android, {
    allocation: accepted.record.builds.android.allocation,
    receipts: [],
  });
  assert.equal(history(remote).length, 3);
});

const rejectedReceipts = [
  {
    label: "a different artifact under an uploaded build number",
    setup: [{ kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") }],
    receipt: { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("2") },
    problem: /new build number/,
  },
  {
    label: "acceptance before any upload",
    setup: [],
    receipt: { kind: "accepted", buildNumber: 1, storeId: "asc-1" },
    problem: /no uploaded artifact/,
  },
  {
    label: "acceptance under a different store ID than the upload",
    setup: [{ kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1"), storeId: "asc-1" }],
    receipt: { kind: "accepted", buildNumber: 1, storeId: "asc-2" },
    problem: /store ID/,
  },
  {
    label: "rejection under a different store ID than the upload",
    setup: [{ kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1"), storeId: "asc-1" }],
    receipt: { kind: "rejected", buildNumber: 1, storeId: "asc-2" },
    problem: /store ID/,
  },
  {
    label: "a change to an accepted platform",
    setup: [
      { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") },
      { kind: "accepted", buildNumber: 1, storeId: "asc-1" },
    ],
    receipt: { kind: "rejected", buildNumber: 1 },
    problem: /already accepted/,
  },
  {
    label: "a build number that is not the current allocation",
    setup: [],
    receipt: { kind: "uploaded", buildNumber: 2, artifactSha256: checksum("1") },
    problem: /not the current allocation/,
  },
  {
    label: "an unknown run",
    setup: [],
    receipt: { runId: 1234, kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") },
    problem: /no allocated mobile builds/,
  },
];

for (const { label, upload, verdict } of [
  {
    label: "a rejection without a store ID is recorded against the uploaded store ID",
    upload: { storeId: "asc-1" },
    verdict: { kind: "rejected", buildNumber: 1 },
  },
  {
    label: "a rejection names the store ID of an upload that had none",
    upload: {},
    verdict: { kind: "rejected", buildNumber: 1, storeId: "asc-9" },
  },
  {
    label: "an acceptance names the store ID of an upload that had none",
    upload: {},
    verdict: { kind: "accepted", buildNumber: 1, storeId: "asc-9" },
  },
]) {
  await test(`${label}`, async () => {
    // Arrange
    const remote = disposableRemote();
    await allocate(remote, { candidate: candidate({ platforms: ["ios"] }) });
    await receipt(remote, {
      kind: "uploaded",
      buildNumber: 1,
      artifactSha256: checksum("1"),
      ...upload,
    });

    // Act
    const result = await receipt(remote, verdict);

    // Assert
    assert.equal(result.changed, true);
    assert.deepEqual(result.record.builds.ios.receipts.at(-1), {
      runAttempt: 1,
      storeId: null,
      ...verdict,
    });
  });
}

await test("a contradictory rejection leaves the upload open for its actual acceptance", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote, { candidate: candidate({ platforms: ["ios"] }) });
  await receipt(remote, {
    kind: "uploaded",
    buildNumber: 1,
    artifactSha256: checksum("1"),
    storeId: "asc-1",
  });
  await assert.rejects(receipt(remote, { kind: "rejected", buildNumber: 1, storeId: "asc-2" }));

  // Act
  const accepted = await receipt(remote, { kind: "accepted", buildNumber: 1, storeId: "asc-1" });
  const retry = await allocate(remote, {
    candidate: candidate({ platforms: ["ios"], runAttempt: 2 }),
    runAttempt: 2,
  });

  // Assert
  assert.deepEqual(
    accepted.record.builds.ios.receipts.map(({ kind, storeId }) => ({ kind, storeId })),
    [
      { kind: "uploaded", storeId: "asc-1" },
      { kind: "accepted", storeId: "asc-1" },
    ],
  );
  assert.deepEqual(retry.outcomes.ios, { outcome: "accepted", buildNumber: 1 });
  assert.deepEqual(stateOf(remote).buildNumbers, { ios: 1, android: 0 });
});

for (const { label, setup, receipt: rejected, problem } of rejectedReceipts) {
  await test(`a receipt for ${label} is refused and changes nothing`, async () => {
    // Arrange
    const remote = disposableRemote();
    await allocate(remote, { candidate: candidate({ platforms: ["ios"] }) });
    await recordAll(remote, setup);
    const before = stateOf(remote);

    // Act
    const attempt = receipt(remote, rejected);

    // Assert
    await assert.rejects(attempt, (error) => error.problems.some((text) => problem.test(text)));
    assert.deepEqual(stateOf(remote), before);
  });
}

await test("a partial retry keeps the accepted platform and rebuilds the other under a new number", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await receipt(remote, { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") });
  await receipt(remote, { kind: "accepted", buildNumber: 1, storeId: "asc-1" });
  await receipt(remote, {
    platform: "android",
    kind: "uploaded",
    buildNumber: 1,
    artifactSha256: checksum("2"),
  });
  const accepted = stateOf(remote).candidates["9001"].builds.ios;

  // Act
  const retry = await allocate(remote, {
    candidate: candidate({ runAttempt: 2 }),
    runAttempt: 2,
  });

  // Assert
  assert.deepEqual(retry.outcomes, {
    ios: { outcome: "accepted", buildNumber: 1 },
    android: { outcome: "reallocated", buildNumber: 2, reason: "rebuilt", supersedes: 1 },
  });
  assert.deepEqual(stateOf(remote).candidates["9001"].builds.ios, accepted);
  const android = stateOf(remote).candidates["9001"].builds.android;
  assert.equal(android.allocation.buildNumber, 2);
  assert.deepEqual(
    android.receipts.map(({ kind, buildNumber, reason }) => ({ kind, buildNumber, reason })),
    [
      { kind: "uploaded", buildNumber: 1, reason: undefined },
      { kind: "superseded", buildNumber: 1, reason: "rebuilt" },
    ],
  );
  assert.equal(android.receipts[1].allocation.buildNumber, 1);
  assert.equal(android.receipts[1].runAttempt, 2);
  await assert.rejects(
    receipt(remote, { platform: "android", kind: "accepted", buildNumber: 1, storeId: "play-1" }),
    (error) => error.problems.some((text) => /not the current allocation/.test(text)),
  );
});

for (const { label, receipts, storeBuildNumbers, reason } of [
  {
    label: "a store rejection",
    receipts: [
      { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") },
      { kind: "rejected", buildNumber: 1 },
    ],
    storeBuildNumbers: {},
    reason: "rejected",
  },
  {
    label: "a store that already holds the unreported build number",
    receipts: [],
    storeBuildNumbers: { ios: 1 },
    reason: "store-ahead",
  },
]) {
  await test(`a retry after ${label} supersedes the old number`, async () => {
    // Arrange
    const remote = disposableRemote();
    await allocate(remote, { candidate: candidate({ platforms: ["ios"] }) });
    await recordAll(remote, receipts);

    // Act
    const retry = await allocate(remote, {
      candidate: candidate({ platforms: ["ios"], runAttempt: 2 }),
      runAttempt: 2,
      storeBuildNumbers,
    });

    // Assert
    assert.deepEqual(retry.outcomes.ios, {
      outcome: "reallocated",
      buildNumber: 2,
      reason,
      supersedes: 1,
    });
    assert.deepEqual(retry.record.builds.ios.receipts.at(-1), {
      kind: "superseded",
      buildNumber: 1,
      runAttempt: 2,
      reason,
      allocation: {
        buildNumber: 1,
        runAttempt: 1,
        previousBuildNumber: 0,
        storeBuildNumber: null,
        approvedBy: ["reviewer"],
      },
    });
  });
}

await test("a missing artifact keeps its number when the store has not reached it", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote, { storeBuildNumbers: { android: 9 } });

  // Act
  const retry = await allocate(remote, {
    candidate: candidate({ runAttempt: 2 }),
    runAttempt: 2,
    storeBuildNumbers: { android: 9 },
  });

  // Assert
  assert.deepEqual(retry.outcomes.android, { outcome: "reused", buildNumber: 10 });
  assert.equal(retry.changed, false);
});

await test("a retry with its original store input supersedes a number a later dispatch saw the store reach", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await allocate(remote, { candidate: candidate({ runId: 9002 }), storeBuildNumbers: { ios: 5 } });
  await allocate(remote, { candidate: candidate({ runId: 9003 }), storeBuildNumbers: { ios: 2 } });

  // Act
  const retry = await allocate(remote, { candidate: candidate({ runAttempt: 2 }), runAttempt: 2 });

  // Assert
  assert.deepEqual(retry.outcomes, {
    ios: { outcome: "reallocated", buildNumber: 8, reason: "store-ahead", supersedes: 1 },
    android: { outcome: "reused", buildNumber: 1 },
  });
  assert.equal(retry.record.builds.ios.allocation.storeBuildNumber, 5);
  assert.equal(retry.record.builds.ios.allocation.previousBuildNumber, 7);
  assert.deepEqual(stateOf(remote).observedStoreBuildNumbers, { ios: 5, android: 0 });
  assert.deepEqual(stateOf(remote).buildNumbers, { ios: 8, android: 3 });
});

await test("a store mark seen by a later dispatch leaves an accepted platform unchanged on retry", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await recordAll(remote, [
    { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") },
    { kind: "accepted", buildNumber: 1, storeId: "asc-1" },
  ]);
  const accepted = stateOf(remote).candidates["9001"].builds.ios;
  await allocate(remote, {
    candidate: candidate({ runId: 9002, sha: "b".repeat(40) }),
    storeBuildNumbers: { ios: 20, android: 3 },
  });

  // Act
  const retry = await allocate(remote, { candidate: candidate({ runAttempt: 2 }), runAttempt: 2 });

  // Assert
  assert.deepEqual(retry.outcomes, {
    ios: { outcome: "accepted", buildNumber: 1 },
    android: { outcome: "reallocated", buildNumber: 5, reason: "store-ahead", supersedes: 1 },
  });
  assert.deepEqual(stateOf(remote).candidates["9001"].builds.ios, accepted);
  assert.deepEqual(stateOf(remote).observedStoreBuildNumbers, { ios: 20, android: 3 });
});

await test("a state written before store marks were kept recovers them from its allocations", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await allocate(remote, { candidate: candidate({ runId: 9002 }), storeBuildNumbers: { ios: 5 } });
  const { observedStoreBuildNumbers: _marks, ...legacy } = stateOf(remote);
  await withStore(remote, async (store) =>
    store.write((await store.read()).tip, legacy, "Write a legacy state"),
  );

  // Act
  const retry = await allocate(remote, { candidate: candidate({ runAttempt: 2 }), runAttempt: 2 });

  // Assert
  assert.deepEqual(retry.outcomes.ios, {
    outcome: "reallocated",
    buildNumber: 7,
    reason: "store-ahead",
    supersedes: 1,
  });
  assert.deepEqual(stateOf(remote).observedStoreBuildNumbers, { ios: 5, android: 0 });
});

for (const { label, change } of [
  { label: "commit", change: { sha: "b".repeat(40) } },
  { label: "mobile version", change: { mobileVersion: "1.5.0" } },
  {
    label: "platform selection",
    change: { platforms: ["ios"], builds: { ios: { allocation: null, receipts: [] } } },
  },
]) {
  await test(`a retry whose candidate changed its ${label} is refused`, async () => {
    // Arrange
    const remote = disposableRemote();
    await allocate(remote);
    const before = stateOf(remote);
    const changed = { ...candidate({ runAttempt: 2 }), ...change };

    // Act
    const attempt = allocate(remote, { candidate: changed, runAttempt: 2 });

    // Assert
    await assert.rejects(attempt, (error) =>
      error.problems.some((text) => /different candidate/.test(text)),
    );
    assert.deepEqual(stateOf(remote), before);
  });
}

await test("receipts and allocations racing on the same state all land", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);

  // Act
  await Promise.all([
    receipt(remote, { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") }),
    receipt(remote, {
      platform: "android",
      kind: "uploaded",
      buildNumber: 1,
      artifactSha256: checksum("2"),
    }),
    ...[9002, 9003, 9004].map((runId) =>
      allocate(remote, { candidate: candidate({ runId, sha: String(runId).padEnd(40, "0") }) }),
    ),
  ]);

  // Assert
  const state = stateOf(remote);
  assert.equal(state.candidates["9001"].builds.ios.receipts.length, 1);
  assert.equal(state.candidates["9001"].builds.android.receipts.length, 1);
  assert.deepEqual(state.buildNumbers, { ios: 4, android: 4 });
  assert.equal(history(remote).length, 6);
});

function environmentResponse(overrides = {}) {
  return {
    id: 77,
    name: environment,
    protection_rules: [
      {
        id: 1,
        type: "required_reviewers",
        prevent_self_review: true,
        reviewers: [{ type: "User", reviewer: { login: "reviewer" } }],
      },
    ],
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    ...overrides,
  };
}

function approvalResponses({
  name = environment,
  environmentBody = environmentResponse({ name }),
  policies = { total_count: 1, branch_policies: [{ id: 5, name: "main", type: "branch" }] },
  approvals = [
    {
      state: "approved",
      environments: [{ id: 77, name }],
      user: { login: "reviewer" },
      comment: "",
    },
  ],
  approvalsRunId = 9001,
} = {}) {
  const repo = `repos/${repository}`;
  const responses = {};
  if (environmentBody) responses[`${repo}/environments/${name}`] = environmentBody;
  if (policies) {
    responses[`${repo}/environments/${name}/deployment-branch-policies?per_page=100`] =
      policies === "null" ? null : policies;
  }
  if (approvals) responses[`${repo}/actions/runs/${approvalsRunId}/approvals`] = approvals;
  return responses;
}

function readFrom(responses) {
  return async (path) => {
    if (!Object.hasOwn(responses, path)) throw new Error("HTTP 404");
    return responses[path];
  };
}

await test("approval is established from this run's review of the protected main-only environment", async () => {
  // Act
  const approval = await verifyApproval({
    read: readFrom(approvalResponses()),
    repository,
    runId: 9001,
    environment,
  });

  // Assert
  assert.deepEqual(approval, { environment, approvers: ["reviewer"] });
});

const unestablishedApprovals = [
  { label: "the environment is absent", scenario: { environmentBody: null } },
  {
    label: "the environment was created by the workflow with no protection",
    scenario: {
      environmentBody: environmentResponse({
        protection_rules: [],
        deployment_branch_policy: null,
      }),
    },
  },
  {
    label: "the environment has a wait timer but no reviewers",
    scenario: {
      environmentBody: environmentResponse({
        protection_rules: [{ id: 2, type: "wait_timer", wait_timer: 5 }],
      }),
    },
  },
  {
    label: "the reviewers rule lists nobody",
    scenario: {
      environmentBody: environmentResponse({
        protection_rules: [{ id: 1, type: "required_reviewers", reviewers: [] }],
      }),
    },
  },
  {
    label: "the environment allows every branch",
    scenario: { environmentBody: environmentResponse({ deployment_branch_policy: null }) },
  },
  {
    label: "the environment allows any protected branch",
    scenario: {
      environmentBody: environmentResponse({
        deployment_branch_policy: { protected_branches: true, custom_branch_policies: false },
      }),
    },
  },
  { label: "the branch rules cannot be read", scenario: { policies: null } },
  { label: "the branch rules come back empty", scenario: { policies: "null" } },
  {
    label: "no branch rule is configured",
    scenario: { policies: { total_count: 0, branch_policies: [] } },
  },
  {
    label: "a branch pattern beyond main is allowed",
    scenario: {
      policies: {
        total_count: 2,
        branch_policies: [
          { id: 5, name: "main", type: "branch" },
          { id: 6, name: "release/*", type: "branch" },
        ],
      },
    },
  },
  {
    label: "the only rule is a tag named main",
    scenario: {
      policies: { total_count: 1, branch_policies: [{ id: 5, name: "main", type: "tag" }] },
    },
  },
  {
    label: "the only rule is a wildcard",
    scenario: {
      policies: { total_count: 1, branch_policies: [{ id: 5, name: "*", type: "branch" }] },
    },
  },
  { label: "no approval history exists", scenario: { approvals: null } },
  { label: "the run has no reviews", scenario: { approvals: [] } },
  {
    label: "the review is still pending",
    scenario: {
      approvals: [
        {
          state: "pending",
          environments: [{ id: 77, name: environment }],
          user: { login: "reviewer" },
        },
      ],
    },
  },
  {
    label: "the reviewer rejected it",
    scenario: {
      approvals: [
        {
          state: "rejected",
          environments: [{ id: 77, name: environment }],
          user: { login: "reviewer" },
        },
      ],
    },
  },
  {
    label: "the approval was for an unrelated environment",
    scenario: {
      approvals: [
        {
          state: "approved",
          environments: [{ id: 12, name: "landing-production" }],
          user: { login: "reviewer" },
        },
      ],
    },
  },
  {
    label: "the approval names a different environment with the same name",
    scenario: {
      approvals: [
        {
          state: "approved",
          environments: [{ id: 78, name: environment }],
          user: { login: "reviewer" },
        },
      ],
    },
  },
  { label: "the approval belongs to an unrelated run", scenario: { approvalsRunId: 9002 } },
];

for (const { label, scenario } of unestablishedApprovals) {
  await test(`approval fails closed when ${label}`, async () => {
    // Act
    const attempt = verifyApproval({
      read: readFrom(approvalResponses(scenario)),
      repository,
      runId: 9001,
      environment,
    });

    // Assert
    await assert.rejects(attempt, (error) => error.problems.length > 0);
  });
}

function fakeGh(dir, responses) {
  const bin = join(dir, "bin");
  execFileSync("mkdir", ["-p", bin]);
  const fixtures = join(dir, "gh-responses.json");
  writeFileSync(fixtures, JSON.stringify(responses));
  const gh = join(bin, "gh");
  writeFileSync(
    gh,
    [
      "#!/usr/bin/env node",
      'const { readFileSync } = require("node:fs");',
      `const responses = JSON.parse(readFileSync(${JSON.stringify(fixtures)}, "utf8"));`,
      "const [command, path] = process.argv.slice(2);",
      'if (command !== "api" || !process.env.GH_TOKEN || !Object.hasOwn(responses, path)) {',
      '  process.stderr.write("gh: Not Found (HTTP 404)\\n");',
      "  process.exit(1);",
      "}",
      "process.stdout.write(JSON.stringify(responses[path]));",
    ].join("\n"),
  );
  chmodSync(gh, 0o755);
  return bin;
}

function runnerEnv(bin, output, summary) {
  return {
    PATH: [bin, dirname(process.execPath), process.env.PATH].join(":"),
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: "refs/heads/main",
    GITHUB_SHA: sha,
    GITHUB_REPOSITORY: repository,
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_RUN_ID: "9001",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_RUN_NUMBER: "17",
    GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/mobile-release.yml@refs/heads/main`,
  };
}

function runCli(args, { remote, responses = approvalResponses(), env = {} }) {
  const dir = scratchDir();
  const output = join(dir, "output");
  const summary = join(dir, "summary");
  writeFileSync(output, "");
  writeFileSync(summary, "");
  const bin = fakeGh(dir, responses);
  const recordPath = join(dir, "allocation.json");
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [script, ...args.map((arg) => arg.replace("{record}", recordPath))],
      {
        env: {
          ...runnerEnv(bin, output, summary),
          MOBILE_VERSION: "1.4.0",
          PLATFORMS: "both",
          SUPPORTED_DESKTOP_VERSIONS: "1.1.0",
          STORE_BUILD_NUMBERS: "",
          IOS_STORE_HISTORY: JSON.stringify(storeHistory()),
          MOBILE_RELEASE_ENVIRONMENT: environment,
          MOBILE_RELEASE_STATE_REMOTE: remote,
          GH_TOKEN: "test-token",
          CANDIDATE_RECORD: JSON.stringify(candidate()),
          ...env,
        },
      },
    );
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.on("error", reject);
    child.on("close", (status) =>
      resolve({
        status,
        stdout,
        outputs: readFileSync(output, "utf8"),
        summary: readFileSync(summary, "utf8"),
        record: existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, "utf8")) : undefined,
      }),
    );
  });
}

await test("the allocate command reserves numbers after approval and publishes the record", async () => {
  // Arrange
  const remote = disposableRemote();

  // Act
  const result = await runCli(["allocate", "{record}"], {
    remote,
    env: { IOS_STORE_HISTORY: JSON.stringify(storeHistory([{ buildNumber: 41 }])) },
  });

  // Assert
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(buildNumbers(result.record), { ios: 42, android: 1 });
  assert.deepEqual(result.record, stateOf(remote).candidates["9001"]);
  assert.equal(result.outputs, `record=${JSON.stringify(result.record)}\n`);
  assert.match(result.summary, /\| ios \| 42 \| allocated \|/);
  assert.match(result.summary, /Approved by: reviewer/);
  assert.doesNotMatch(result.stdout + result.summary, /test-token/);
});

const refusedAllocations = [
  { label: "approval is absent", scenario: { responses: approvalResponses({ approvals: [] }) } },
  {
    label: "the environment is absent",
    scenario: { responses: approvalResponses({ environmentBody: null }) },
  },
  { label: "no token is available", scenario: { env: { GH_TOKEN: "" } } },
  {
    label: "the candidate failed a required check",
    scenario: {
      env: {
        CANDIDATE_RECORD: JSON.stringify(
          candidate({
            authorized: false,
            checks: {
              quality: "success",
              journeys: { result: "failure", platforms: { ios: "failure", android: "success" } },
            },
          }),
        ),
      },
    },
  },
  {
    label: "the candidate claims authorization over a skipped check",
    scenario: {
      env: {
        CANDIDATE_RECORD: JSON.stringify(
          candidate({
            checks: {
              quality: "skipped",
              journeys: { result: "success", platforms: { ios: "success", android: "success" } },
            },
          }),
        ),
      },
    },
  },
  {
    label: "the candidate comes from an unrelated run",
    scenario: { env: { CANDIDATE_RECORD: JSON.stringify(candidate({ runId: 9002 })) } },
  },
  { label: "the candidate record is missing", scenario: { env: { CANDIDATE_RECORD: "" } } },
  {
    label: "the environment name is not a name",
    scenario: { env: { MOBILE_RELEASE_ENVIRONMENT: "" } },
  },
  { label: "the store numbers are malformed", scenario: { env: { STORE_BUILD_NUMBERS: "ios=x" } } },
  {
    label: "iOS store numbers are simulated",
    scenario: { env: { STORE_BUILD_NUMBERS: "ios=41" } },
  },
  { label: "the iOS store history is missing", scenario: { env: { IOS_STORE_HISTORY: "" } } },
  {
    label: "the iOS store history names another group",
    scenario: {
      env: {
        IOS_STORE_HISTORY: JSON.stringify({
          ...storeHistory(),
          group: { id: "g", name: "Testers", internal: true, automatic: true },
        }),
      },
    },
  },
  {
    label: "the dispatch is not from main",
    scenario: { env: { GITHUB_REF: "refs/heads/feature" } },
  },
];

for (const { label, scenario } of refusedAllocations) {
  await test(`the allocate command writes nothing when ${label}`, async () => {
    // Arrange
    const remote = disposableRemote();

    // Act
    const result = await runCli(["allocate", "{record}"], { remote, ...scenario });

    // Assert
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /::error::/);
    assert.equal(result.record, undefined);
    assert.equal(result.outputs, "");
    assert.equal(hasState(remote), false);
  });
}

await test("the receipt command appends an upload receipt after approval", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);

  // Act
  const result = await runCli(["receipt"], {
    remote,
    env: {
      GITHUB_RUN_ATTEMPT: "2",
      RECEIPT_PLATFORM: "android",
      RECEIPT_KIND: "uploaded",
      RECEIPT_BUILD_NUMBER: "1",
      RECEIPT_ARTIFACT_SHA256: checksum("3"),
      RECEIPT_SYMBOLS: "mapping:android-1, native-symbols:android-1",
      RECEIPT_STORE_ID: "",
    },
  });

  // Assert
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(stateOf(remote).candidates["9001"].builds.android.receipts, [
    {
      kind: "uploaded",
      buildNumber: 1,
      runAttempt: 2,
      artifactSha256: checksum("3"),
      symbols: ["mapping:android-1", "native-symbols:android-1"],
      storeId: null,
    },
  ]);
});

for (const { label, env, responses = approvalResponses() } of [
  { label: "an unknown kind", env: { RECEIPT_KIND: "approved" } },
  { label: "an unselected platform", env: { RECEIPT_PLATFORM: "web" } },
  { label: "a malformed build number", env: { RECEIPT_BUILD_NUMBER: "01" } },
  { label: "a malformed checksum", env: { RECEIPT_ARTIFACT_SHA256: "abc" } },
  { label: "a malformed symbol reference", env: { RECEIPT_SYMBOLS: "ok, bad ref" } },
  {
    label: "an acceptance without a store ID",
    env: { RECEIPT_KIND: "accepted", RECEIPT_ARTIFACT_SHA256: "" },
  },
  {
    label: "an acceptance that carries an artifact",
    env: { RECEIPT_KIND: "accepted", RECEIPT_STORE_ID: "asc-1" },
  },
  { label: "missing approval", env: {}, responses: approvalResponses({ approvals: [] }) },
]) {
  await test(`the receipt command refuses ${label}`, async () => {
    // Arrange
    const remote = disposableRemote();
    await allocate(remote);
    const before = stateOf(remote);

    // Act
    const result = await runCli(["receipt"], {
      remote,
      responses,
      env: {
        RECEIPT_PLATFORM: "ios",
        RECEIPT_KIND: "uploaded",
        RECEIPT_BUILD_NUMBER: "1",
        RECEIPT_ARTIFACT_SHA256: checksum("3"),
        RECEIPT_SYMBOLS: "",
        RECEIPT_STORE_ID: "",
        ...env,
      },
    });

    // Assert
    assert.equal(result.status, 1, result.stdout);
    assert.deepEqual(stateOf(remote), before);
  });
}

await test("a new dispatch of a delivered commit and version reserves no duplicate build", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await recordAll(remote, [{ kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") }]);
  const before = stateOf(remote);

  // Act
  const attempt = allocate(remote, { candidate: candidate({ runId: 9002 }) });

  // Assert
  await assert.rejects(attempt, (error) =>
    error.problems.some((problem) => /ios build 1 of run 9001 already delivered/.test(problem)),
  );
  assert.deepEqual(stateOf(remote), before);
});

await test("Android keeps allocating for a second dispatch after delivery", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await receipt(remote, {
    platform: "android",
    kind: "uploaded",
    buildNumber: 1,
    artifactSha256: checksum("1"),
  });

  // Act
  const { record } = await allocate(remote, {
    candidate: candidate({ runId: 9002, platforms: ["android"] }),
  });

  // Assert
  assert.deepEqual(buildNumbers(record), { android: 2 });
});

await test("two preallocated runs cannot both start TestFlight delivery", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await allocate(remote, { candidate: candidate({ runId: 9002 }) });

  // Act
  await receipt(remote, {
    runId: 9002,
    kind: "uploaded",
    buildNumber: 2,
    artifactSha256: checksum("2"),
  });

  // Assert
  const duplicate = (error) =>
    error.problems.some((problem) => problem.includes("already delivered"));
  await assert.rejects(reconcile(remote, []), duplicate);
  await assert.rejects(
    receipt(remote, { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") }),
    duplicate,
  );
});

await test("an upload started after reconciliation cannot be superseded by allocation", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await reconcile(remote, []);
  await receipt(remote, { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") });

  // Act
  const retry = allocate(remote, { runAttempt: 2 });

  // Assert
  await assert.rejects(retry, (error) => error.problems.some((p) => /unsettled/.test(p)));
  assert.equal(stateOf(remote).buildNumbers.ios, 1);
});

await test("only the uploader that advances the ref wins when concurrent claims create the same commit", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  const date = "2026-01-01T00:00:00Z";
  const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const claim = (store) =>
    recordReceipt({
      store,
      runId: 9001,
      runAttempt: 1,
      platform: "ios",
      receipt: { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") },
    });

  // Act
  const [winner, delayed] = await withStore(
    remote,
    async (slow) => {
      const race = readThenYield(slow, () => withStore(remote, claim, env));
      const result = await claim(race.store);
      return [await race.competitor(), result];
    },
    env,
  );

  // Assert
  assert.equal(winner.changed, true);
  assert.equal(delayed.changed, false);
  assert.equal(history(remote).length, 2);
});

await test("only one uploader can claim an identical IPA, even with concurrent approval", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  const claim = () =>
    runCli(["claim"], {
      remote,
      responses: approvalResponses({ name: "ios-testflight" }),
      env: {
        MOBILE_RELEASE_ENVIRONMENT: "ios-testflight",
        RECEIPT_BUILD_NUMBER: "1",
        RECEIPT_ARTIFACT_SHA256: checksum("1"),
      },
    });

  // Act
  const results = await Promise.all([claim(), claim()]);

  // Assert
  assert.deepEqual(
    results.map((result) => result.status).sort((a, b) => a - b),
    [0, 1],
  );
  assert.match(results.find((result) => result.status === 1).stdout, /already claimed/);
  assert.equal(stateOf(remote).candidates["9001"].builds.ios.receipts.length, 1);
});

function reconcile(remote, builds, runAttempt = 2) {
  return withStore(remote, (store) =>
    reconcileDelivery({
      store,
      runId: 9001,
      runAttempt,
      history: parseStoreHistory(JSON.stringify(storeHistory(builds))),
    }),
  );
}

await test("an upload accepted before its job was cancelled is recorded, not uploaded again", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await receipt(remote, { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") });

  // Act
  const reconciled = await reconcile(remote, [{ buildNumber: 1 }]);
  const retry = await allocate(remote, { candidate: candidate({ runAttempt: 2 }), runAttempt: 2 });

  // Assert
  assert.deepEqual(reconciled.decision, {
    action: "record",
    kind: "accepted",
    storeId: "asc-1",
    buildNumber: 1,
  });
  assert.deepEqual(retry.outcomes.ios, { outcome: "accepted", buildNumber: 1 });
  assert.deepEqual(stateOf(remote).candidates["9001"].builds.ios.receipts.at(-1), {
    kind: "accepted",
    buildNumber: 1,
    runAttempt: 2,
    storeId: "asc-1",
  });
});

for (const { label, receipts, builds } of [
  {
    label: "an upload is not visible yet",
    receipts: [{ kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") }],
    builds: [],
  },
  {
    label: "the store holds the number without an upload receipt",
    receipts: [],
    builds: [{ buildNumber: 1 }],
  },
  {
    label: "the build is still processing",
    receipts: [{ kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") }],
    builds: [{ buildNumber: 1, state: "PROCESSING", inGroup: false }],
  },
  {
    label: "the processed build has not reached the internal group",
    receipts: [{ kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") }],
    builds: [{ buildNumber: 1, inGroup: false }],
  },
]) {
  await test(`reconciliation changes nothing when ${label}`, async () => {
    // Arrange
    const remote = disposableRemote();
    await allocate(remote);
    await recordAll(remote, receipts);
    const before = stateOf(remote);

    // Act
    const attempt = reconcile(remote, builds);

    // Assert
    await assert.rejects(attempt, (error) => error.problems.length > 0);
    assert.deepEqual(stateOf(remote), before);
  });
}

await test("a re-run after a failed processing result reserves a new iOS number", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await receipt(remote, { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") });
  const failed = [{ buildNumber: 1, state: "FAILED", inGroup: false }];
  await runCli(["reconcile"], {
    remote,
    env: { GITHUB_RUN_ATTEMPT: "2", IOS_STORE_HISTORY: JSON.stringify(storeHistory(failed)) },
  });

  // Act
  const result = await runCli(["allocate", "{record}"], {
    remote,
    env: { GITHUB_RUN_ATTEMPT: "3", IOS_STORE_HISTORY: JSON.stringify(storeHistory(failed)) },
  });

  // Assert
  assert.equal(result.status, 0, result.stdout);
  assert.equal(result.record.builds.ios.allocation.buildNumber, 2);
  assert.match(result.summary, /\| ios \| 2 \| reallocated \(rejected, supersedes 1\) \|/);
  assert.equal(result.record.builds.ios.receipts[1].kind, "rejected");
});

await test("the reconcile command reports an unused number as ready to upload", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);

  // Act
  const result = await runCli(["reconcile"], { remote });

  // Assert
  assert.equal(result.status, 0, result.stdout);
  assert.equal(result.outputs, "action=upload\nbuild-number=1\nkind=\n");
});

await test("the reconcile command records a failed processing result and fails visibly", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await receipt(remote, { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") });

  // Act
  const result = await runCli(["reconcile"], {
    remote,
    env: {
      IOS_STORE_HISTORY: JSON.stringify(
        storeHistory([{ buildNumber: 1, state: "FAILED", inGroup: false }]),
      ),
    },
  });

  // Assert
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /::error::App Store Connect rejected ios build 1/);
  assert.equal(result.outputs, "action=record\nbuild-number=1\nkind=rejected\n");
  assert.equal(stateOf(remote).candidates["9001"].builds.ios.receipts.at(-1).kind, "rejected");
});

await test("re-running delivery of a rejected build still reports rejection", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);
  await receipt(remote, { kind: "uploaded", buildNumber: 1, artifactSha256: checksum("1") });
  await reconcile(remote, [{ buildNumber: 1, state: "INVALID" }]);

  // Act
  const result = await runCli(["reconcile"], { remote, env: { GITHUB_RUN_ATTEMPT: "3" } });

  // Assert
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.summary, /iOS build 1.*rejected/i);
  assert.doesNotMatch(result.summary, /accepted/);
});

function stepsOf(job) {
  return job.steps ?? [];
}

await test("allocation is opt-in and runs only after an authorized, successful candidate", () => {
  // Arrange
  const { on } = parse(readFileSync(workflowPath, "utf8"));

  // Act
  const allocateInput = on.workflow_dispatch.inputs.allocate;
  const storeInput = on.workflow_dispatch.inputs["simulated-store-build-numbers"];

  // Assert
  assert.deepEqual(
    [allocateInput.type, allocateInput.default, allocateInput.required],
    ["boolean", false, false],
  );
  assert.deepEqual(
    [storeInput.type, storeInput.default, storeInput.required],
    ["string", "", false],
  );
  assert.equal(on.workflow_dispatch.inputs.testflight.default, false);
});

function releaseJobs(
  jobs,
  {
    allocate = true,
    testflight = true,
    ios = true,
    platforms = ios ? "ios" : "android",
    authorized = true,
    candidateResult = "success",
    historyResult = "success",
    allocationResult = "success",
    cancelled = false,
  },
) {
  const needs = {
    source: { result: "success", outputs: { ios: String(ios) } },
    candidate: { result: candidateResult, outputs: { authorized: String(authorized) } },
  };
  const selected = [];
  for (const [id, result] of [
    ["history", historyResult],
    ["allocate", allocationResult],
    ["testflight", "success"],
  ]) {
    const job = jobs[id];
    const dependencies = Object.fromEntries(job.needs.map((name) => [name, needs[name]]));
    const runs = enabled(
      job.if,
      {
        inputs: { allocate, testflight, platforms },
        needs: dependencies,
        cancelled: () => cancelled,
      },
      Object.values(dependencies).every((dep) => dep.result === "success") && !cancelled,
    );
    if (runs) selected.push(id);
    needs[id] = { result: runs ? result : "skipped" };
  }
  return selected;
}

for (const [scenario, expected] of [
  [{}, ["testflight"]],
  [{ platforms: "both" }, ["history", "allocate", "testflight"]],
  [{ allocate: false }, []],
  [{ testflight: false }, ["history", "allocate"]],
  [{ ios: false }, ["allocate"]],
  [{ authorized: false }, []],
  [{ candidateResult: "failure" }, []],
  [{ platforms: "both", historyResult: "failure" }, ["history"]],
  [{ platforms: "both", allocationResult: "failure" }, ["history", "allocate"]],
  [{ cancelled: true }, []],
]) {
  await test(`mobile release selects the approved jobs for ${JSON.stringify(scenario)}`, () => {
    // Arrange
    const { jobs } = parse(readFileSync(workflowPath, "utf8"));

    // Act
    const selected = releaseJobs(jobs, scenario);

    // Assert
    assert.deepEqual(selected, expected);
  });
}

await test("only the environment-gated state jobs hold write access, and each verifies its own environment", () => {
  // Arrange
  const text = readFileSync(workflowPath, "utf8");
  const { jobs } = parse(text);

  // Act
  const writers = Object.entries(jobs).filter(([, job]) =>
    Object.values(job.permissions ?? {}).includes("write"),
  );
  const gated = Object.entries(jobs).filter(([, job]) => job.environment !== undefined);
  const context = {
    needs: {
      source: { outputs: { sha } },
      candidate: { outputs: { record: "candidate" } },
      history: { outputs: { history: "store" } },
    },
    github: { token: "fixture" },
    inputs: { "simulated-store-build-numbers": "android=10" },
  };
  const allocation = envFor(
    stepsOf(jobs.allocate).find((step) => step.env?.CANDIDATE_RECORD).env,
    context,
  );
  const checkouts = ["history", "allocate", "testflight"].map((id) =>
    envFor(
      stepsOf(jobs[id]).find((step) => step.uses?.startsWith("actions/checkout@")).with,
      context,
    ),
  );
  const secretJobs = Object.entries(jobs).filter(([, job]) =>
    /secrets\./.test(JSON.stringify(job)),
  );

  // Assert
  assert.deepEqual(writers.map(([id]) => id).sort(), ["allocate", "testflight"]);
  assert.deepEqual(Object.fromEntries(gated.map(([id, job]) => [id, job.environment])), {
    history: "ios-testflight",
    allocate: environment,
    testflight: "ios-testflight",
  });
  assert.deepEqual(secretJobs.map(([id]) => id).sort(), ["history", "testflight"]);
  assert.deepEqual(jobs.history.permissions, { contents: "read" });
  assert.deepEqual(jobs.allocate.permissions, { actions: "read", contents: "write" });
  assert.deepEqual(jobs.testflight.permissions, { actions: "read", contents: "write" });
  assert.deepEqual(jobs.allocate.concurrency, { group: "mobile-release-state", queue: "max" });
  assert.equal(allocation.MOBILE_RELEASE_ENVIRONMENT, jobs.allocate.environment);
  assert.equal(jobs.testflight.env.MOBILE_RELEASE_ENVIRONMENT, jobs.testflight.environment);
  assert.equal(allocation.CANDIDATE_RECORD, "candidate");
  assert.equal(allocation.IOS_STORE_HISTORY, "store");
  assert.equal(allocation.GH_TOKEN, "fixture");
  assert.equal(allocation.STORE_BUILD_NUMBERS, "android=10");
  assert.equal(allocation.MOBILE_RELEASE_STATE_REMOTE, undefined);
  assert.deepEqual(checkouts, Array(3).fill({ ref: sha, "persist-credentials": false }));
});

function deliver(remote, interrupt, attempt = 1, builds = [], record) {
  const dir = scratchDir();
  const bin = fakeGh(dir, approvalResponses({ name: "ios-testflight" }));
  const uploads = join(dir, "uploads");
  writeFileSync(uploads, "");
  const job = parse(readFileSync(workflowPath, "utf8")).jobs.testflight;
  const result = runDelivery(
    job,
    bin,
    dir,
    {
      ...runnerEnv(bin, join(dir, "output"), join(dir, "summary")),
      GITHUB_RUN_ATTEMPT: String(attempt),
      MOBILE_RELEASE_STATE_REMOTE: remote,
      STORE_HISTORY: JSON.stringify(storeHistory(builds)),
      AFTER_UPLOAD: JSON.stringify(storeHistory([{ buildNumber: 1 }])),
      INTERRUPT: interrupt,
      UPLOADS: uploads,
    },
    record,
  );
  return { ...result, uploads: readFileSync(uploads, "utf8") };
}

await test("one iOS approval allocates, delivers and skips an already accepted build on retry", () => {
  // Arrange
  const remote = disposableRemote();
  const record = candidate({ platforms: ["ios"] });

  // Act
  const first = deliver(remote, "", 1, [], record);
  const retry = deliver(remote, "", 2, [{ buildNumber: 1 }], record);

  // Assert
  assert.equal(first.status, 0, first.log);
  assert.equal(first.uploads, "fixture\n");
  assert.equal(retry.status, 0, retry.log);
  assert.equal(retry.uploads, "");
  assert.equal(stateOf(remote).buildNumbers.ios, 1);
});

for (const [interruption, diagnostic] of [
  ["before-lane", /Cancelled/],
  ["bundle", /Unexpected IPA bundle identifier/],
  ["account", /Account unavailable/],
  ["signing", /signature does not verify/],
]) {
  await test(`TestFlight can retry after ${interruption} failure without duplicating an upload`, async () => {
    // Arrange
    const remote = disposableRemote();
    await allocate(remote);

    // Act
    const stopped = deliver(remote, interruption);
    const retry = deliver(remote, "transport", 2);

    // Assert
    assert.notEqual(stopped.status, 0);
    assert.match(stopped.log, diagnostic);
    assert.equal(stopped.uploads, "");
    assert.equal(retry.uploads, "fixture\n", retry.log);
    assert.equal(stateOf(remote).candidates["9001"].builds.ios.receipts[0].runAttempt, 2);
  });
}

await test("delivery records internal availability on success and a rerun skips upload", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);

  // Act
  const first = deliver(remote, "");
  const retry = deliver(remote, "", 2, [{ buildNumber: 1 }]);

  // Assert
  assert.equal(first.status, 0, first.log);
  assert.equal(first.uploads, "fixture\n");
  assert.equal(retry.status, 0, retry.log);
  assert.equal(retry.uploads, "");
  assert.deepEqual(stateOf(remote).candidates["9001"].builds.ios.receipts.at(-1), {
    kind: "accepted",
    buildNumber: 1,
    runAttempt: 1,
    storeId: "asc-1",
  });
});

await test("interrupted transport blocks retries until Apple confirms internal availability", async () => {
  // Arrange
  const remote = disposableRemote();
  await allocate(remote);

  // Act
  const first = deliver(remote, "transport");
  const uncertain = deliver(remote, "", 2);
  const settled = deliver(remote, "", 3, [{ buildNumber: 1 }]);

  // Assert
  assert.match(first.log, /Transport interrupted/);
  assert.equal(first.uploads, "fixture\n");
  assert.notEqual(uncertain.status, 0);
  assert.match(uncertain.log, /not visible/);
  assert.equal(uncertain.uploads, "");
  assert.equal(settled.status, 0, settled.log);
  assert.equal(settled.uploads, "");
  const receipts = stateOf(remote).candidates["9001"].builds.ios.receipts;
  assert.deepEqual(
    receipts.map((entry) => entry.kind),
    ["uploaded", "accepted"],
  );
  assert.equal(receipts[1].storeId, "asc-1");
  assert.match(
    receipts[0].symbols.join(","),
    /^archive:actions\/123,archive-sha256:[a-f0-9]{64},dsym:1234$/,
  );
});

function branchPattern(pattern) {
  const source = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replaceAll("\u0000", ".*");
  return new RegExp(`^${source}$`);
}

await test("the state lives on an ordinary branch that no workflow runs on and no release reads", () => {
  // Arrange
  const workflowsDir = dirname(workflowPath);
  const workflows = readdirSync(workflowsDir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => ({ name, on: parse(readFileSync(join(workflowsDir, name), "utf8")).on }));
  const branch = STATE_REF.replace(/^refs\/heads\//, "");

  // Act
  const branchTriggers = workflows.flatMap(({ name, on }) =>
    ["push", "create", "delete"]
      .filter((event) => on !== null && typeof on === "object" && Object.hasOwn(on, event))
      .map((event) => ({ name, event, branches: on[event]?.branches })),
  );
  const matching = branchTriggers.filter(
    ({ event, branches }) =>
      event !== "push" ||
      !Array.isArray(branches) ||
      branches.some((pattern) => branchPattern(pattern).test(branch)),
  );

  // Assert
  assert.match(STATE_REF, /^refs\/heads\/[a-z0-9-]+$/);
  assert.notEqual(branch, "main");
  assert.doesNotMatch(branch, /^v/);
  assert.deepEqual(matching, []);
});
