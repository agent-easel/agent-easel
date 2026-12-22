import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("mobile-store-promotion.mjs", import.meta.url));

function evidence(store = "app-store") {
  const platform = store === "app-store" ? "ios" : "android";
  const other = platform === "ios" ? "android" : "ios";
  const build = {
    store,
    repository: "fixture/agent-easel",
    runId: 314,
    uploadAttempt: 2,
    sha: "1".repeat(40),
    mobileVersion: "1.2.3",
    buildNumber: platform === "ios" ? 42 : 1203,
    storeId: platform === "ios" ? "asc-build-42" : "1203",
    artifactSha256: "2".repeat(64),
  };
  return {
    candidate: {
      schema: "agent-easel/mobile-release-candidate",
      schemaVersion: 1,
      ref: "refs/heads/main",
      sha: build.sha,
      mobileVersion: build.mobileVersion,
      workflowRun: {
        repository: build.repository,
        workflowRef: "fixture/agent-easel/.github/workflows/mobile-release.yml@refs/heads/main",
        runId: 314,
        runAttempt: 1,
        runNumber: 23,
        url: "https://github.com/fixture/agent-easel/actions/runs/314/attempts/1",
      },
      platforms: [platform, other],
      supportedDesktopVersions: ["1.0.0", "1.1.0"],
      authorized: true,
      checks: {
        quality: "success",
        journeys: { result: "success", platforms: { [platform]: "success", [other]: "success" } },
      },
      builds: {
        [platform]: {
          allocation: { buildNumber: build.buildNumber, runAttempt: 1 },
          receipts: [
            {
              kind: "uploaded",
              buildNumber: build.buildNumber,
              runAttempt: 2,
              artifactSha256: build.artifactSha256,
              storeId: null,
            },
            {
              kind: "accepted",
              buildNumber: build.buildNumber,
              runAttempt: 3,
              storeId: build.storeId,
            },
          ],
        },
        [other]: { allocation: null, receipts: [] },
      },
    },
    stores: {
      [store]: {
        rehearsal: { build: { ...build }, verdict: "passed", desktopVersions: ["1.1.0", "1.0.0"] },
        readiness: { build: { ...build }, listingApproved: true, reviewerAccessVerified: true },
        approval: {
          build: { ...build },
          decision: "approve-public-promotion",
          owner: "Fixture Owner",
        },
      },
    },
  };
}

function dryRun(store, packet) {
  const dir = mkdtempSync(join(tmpdir(), "mobile-promotion-"));
  try {
    const path = join(dir, "evidence.json");
    const input = JSON.stringify(packet);
    writeFileSync(path, input);
    const result = spawnSync(process.execPath, [script, store, path], {
      cwd: dir,
      env: {},
      encoding: "utf8",
    });
    assert.equal(readFileSync(path, "utf8"), input);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await test("the App Store dry run identifies the approved build while Play is pending", () => {
  // Act
  const result = dryRun("app-store", evidence());

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    store: "app-store",
    mobileVersion: "1.2.3",
    buildNumber: 42,
    storeId: "asc-build-42",
    sha: "1111111111111111111111111111111111111111",
    runId: 314,
    approval: "approved",
  });
});

await test("the Google Play dry run identifies the approved version code while iOS is pending", () => {
  // Act
  const result = dryRun("google-play", evidence("google-play"));

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    store: "google-play",
    mobileVersion: "1.2.3",
    buildNumber: 1203,
    storeId: "1203",
    sha: "1111111111111111111111111111111111111111",
    runId: 314,
    approval: "approved",
  });
});

for (const store of ["app-store", "google-play"]) {
  await test(`${store} blocks a candidate attempt newer than allocation`, () => {
    // Arrange
    const packet = evidence(store);
    packet.candidate.workflowRun.runAttempt = 4;
    packet.candidate.workflowRun.url =
      "https://github.com/fixture/agent-easel/actions/runs/314/attempts/4";

    // Act
    const result = dryRun(store, packet);

    // Assert
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /candidate attempt.*allocation/i);
  });

  for (const candidateAttempt of [1, 2]) {
    await test(`${store} approves allocation and settlement on attempt 2 for candidate attempt ${candidateAttempt}`, () => {
      // Arrange
      const packet = evidence(store);
      const [platform] = packet.candidate.platforms;
      const { allocation, receipts } = packet.candidate.builds[platform];
      packet.candidate.workflowRun.runAttempt = candidateAttempt;
      packet.candidate.workflowRun.url = `https://github.com/fixture/agent-easel/actions/runs/314/attempts/${candidateAttempt}`;
      allocation.runAttempt = 2;
      receipts[0].symbols = ["archive:actions/123"];
      receipts[1].runAttempt = 2;

      // Act
      const result = dryRun(store, packet);

      // Assert
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).approval, "approved");
    });
  }

  for (const { label, fields } of [
    { label: "a conflicting checksum", fields: { artifactSha256: "3".repeat(64) } },
    { label: "a matching checksum", fields: { artifactSha256: "2".repeat(64) } },
    { label: "symbols", fields: { symbols: ["archive:actions/123"] } },
  ]) {
    await test(`${store} blocks an accepted receipt carrying ${label}`, () => {
      // Arrange
      const packet = evidence(store);
      const [platform] = packet.candidate.platforms;
      Object.assign(packet.candidate.builds[platform].receipts[1], fields);

      // Act
      const result = dryRun(store, packet);

      // Assert
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /accepted receipt.*no artifact checksum or symbols/i);
    });
  }
}

await test("Play blocks a receipt for a different version code even if every attestation repeats it", () => {
  // Arrange
  const packet = evidence("google-play");
  packet.candidate.builds.android.receipts[1].storeId = "1204";
  const { approval, readiness, rehearsal } = packet.stores["google-play"];
  approval.build.storeId = "1204";
  readiness.build.storeId = "1204";
  rehearsal.build.storeId = "1204";

  // Act
  const result = dryRun("google-play", packet);

  // Assert
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /version code/);
});

const blockedCases = [
  { label: "missing candidate", change: (packet) => delete packet.candidate, reason: /candidate/ },
  {
    label: "failed candidate checks",
    change: (packet) => {
      packet.candidate.checks.journeys.platforms.ios = "failure";
    },
    reason: /successful required checks/,
  },
  {
    label: "missing upload",
    change: (packet) => packet.candidate.builds.ios.receipts.shift(),
    reason: /uploaded receipt/,
  },
  {
    label: "unsettled upload",
    change: (packet) => packet.candidate.builds.ios.receipts.pop(),
    reason: /accepted receipt/,
  },
  {
    label: "malformed receipt history",
    change: (packet) => {
      packet.candidate.builds.ios.receipts.push({ kind: "rejected", buildNumber: "42" });
    },
    reason: /receipt history/,
  },
  {
    label: "conflicting receipt store IDs",
    change: (packet) => {
      packet.candidate.builds.ios.receipts[0].storeId = "asc-build-41";
    },
    reason: /consistent store identifier/,
  },
  {
    label: "missing rehearsal",
    change: (_, selected) => delete selected.rehearsal,
    reason: /physical beta rehearsal/,
  },
  {
    label: "pending rehearsal",
    change: (_, selected) => {
      selected.rehearsal.verdict = "pending";
    },
    reason: /physical beta rehearsal/,
  },
  {
    label: "missing desktop coverage",
    change: (_, selected) => selected.rehearsal.desktopVersions.pop(),
    reason: /desktop versions/,
  },
  {
    label: "different rehearsal run",
    change: (_, selected) => {
      selected.rehearsal.build.runId = 315;
    },
    reason: /physical beta rehearsal/,
  },
  {
    label: "different rehearsal upload attempt",
    change: (_, selected) => {
      selected.rehearsal.build.uploadAttempt = 1;
    },
    reason: /physical beta rehearsal/,
  },
  {
    label: "different rehearsal store build",
    change: (_, selected) => {
      selected.rehearsal.build.storeId = "asc-build-41";
    },
    reason: /physical beta rehearsal/,
  },
  {
    label: "unfinished listing",
    change: (_, selected) => {
      selected.readiness.listingApproved = false;
    },
    reason: /approved listing/i,
  },
  {
    label: "unverified reviewer access",
    change: (_, selected) => {
      delete selected.readiness.reviewerAccessVerified;
    },
    reason: /reviewer access/,
  },
  {
    label: "missing approval",
    change: (_, selected) => delete selected.approval,
    reason: /public promotion/,
  },
  {
    label: "beta approval only",
    change: (_, selected) => {
      selected.approval.decision = "approve-beta";
    },
    reason: /public promotion/,
  },
  {
    label: "approval for a different store",
    change: (_, selected) => {
      selected.approval.build.store = "google-play";
    },
    reason: /public promotion/,
  },
  {
    label: "approval for a different commit",
    change: (_, selected) => {
      selected.approval.build.sha = "3".repeat(40);
    },
    reason: /public promotion/,
  },
];

for (const { label, change, reason } of blockedCases) {
  await test(`the App Store dry run blocks ${label}`, () => {
    // Arrange
    const packet = evidence();
    change(packet, packet.stores["app-store"]);

    // Act
    const result = dryRun("app-store", packet);

    // Assert
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, reason);
  });
}

const secret = "fixture-secret-do-not-print";
const pairingLink = "https://example.invalid/pair/fixture-private-invitation";

await test("an approved dry run omits private evidence from its output", () => {
  // Arrange
  const packet = evidence();
  const store = packet.stores["app-store"];
  store.rehearsal.pairingLink = pairingLink;
  store.approval.privateToken = secret;

  // Act
  const approved = dryRun("app-store", packet);

  // Assert
  assert.equal(approved.status, 0, approved.stderr);
  assert.doesNotMatch(
    approved.stdout + approved.stderr,
    /fixture-secret|fixture-private-invitation/,
  );
});

await test("a blocked dry run omits rejected evidence from diagnostics", () => {
  // Arrange
  const packet = evidence();
  const { approval } = packet.stores["app-store"];
  approval.build.storeId = pairingLink;
  approval.decision = secret;

  // Act
  const blocked = dryRun("app-store", packet);

  // Assert
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /public promotion/);
  assert.doesNotMatch(blocked.stdout + blocked.stderr, /fixture-secret|fixture-private-invitation/);
});
