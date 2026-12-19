import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HISTORY_SCHEMA,
  deliveryDecision,
  parseStoreHistory,
  storeBuildMark,
} from "./testflight-history.mjs";

function history(builds = [], group = {}) {
  return {
    schema: HISTORY_SCHEMA,
    schemaVersion: 1,
    bundleId: "app.agenteasel.mobile",
    group: {
      id: "group-1",
      name: "AgentEasel Internal",
      internal: true,
      automatic: true,
      ...group,
    },
    builds,
  };
}

function storeBuild(buildNumber, fields = {}) {
  return {
    id: `asc-${buildNumber}`,
    version: "1.4.0",
    buildNumber,
    state: "VALID",
    expired: false,
    inGroup: true,
    internalState: "IN_BETA_TESTING",
    ...fields,
  };
}

const parse = (value) => parseStoreHistory(JSON.stringify(value));

await test("the store mark is the highest build number App Store Connect holds", () => {
  // Arrange
  const parsed = parse(
    history([storeBuild(7), storeBuild(41, { version: "1.3.0" }), storeBuild(9)]),
  );

  // Act
  const mark = storeBuildMark(parsed);

  // Assert
  assert.equal(mark, 41);
  assert.equal(storeBuildMark(parse(history())), 0);
});

for (const { label, value } of [
  { label: "not JSON", value: "{" },
  { label: "another schema", value: JSON.stringify({ ...history(), schema: "other" }) },
  {
    label: "another app",
    value: JSON.stringify({ ...history(), bundleId: "app.example.other" }),
  },
  {
    label: "a group that is not AgentEasel Internal",
    value: JSON.stringify(history([], { name: "AgentEasel External" })),
  },
  {
    label: "an external group",
    value: JSON.stringify(history([], { internal: false })),
  },
  {
    label: "a group without automatic distribution",
    value: JSON.stringify(history([], { automatic: false })),
  },
  {
    label: "an unknown processing state",
    value: JSON.stringify(history([storeBuild(3, { state: "DONE" })])),
  },
  {
    label: "a malformed build number",
    value: JSON.stringify(history([storeBuild("3")])),
  },
  {
    label: "a build without a store ID",
    value: JSON.stringify(history([storeBuild(3, { id: "" })])),
  },
]) {
  await test(`store history is refused when it has ${label}`, () => {
    // Act
    const parsing = () => parseStoreHistory(value);

    // Assert
    assert.throws(parsing, (error) => error.problems.length > 0);
  });
}

const allocated = { status: "allocated", buildNumber: 42, mobileVersion: "1.4.0" };
const uploaded = { ...allocated, status: "uploaded", uploadedStoreId: null };

for (const { label, platform, builds, expected } of [
  {
    label: "an unused number is uploaded",
    platform: allocated,
    builds: [storeBuild(41)],
    expected: { action: "upload", buildNumber: 42 },
  },
  {
    label: "a processed build in the exact internal group is accepted",
    platform: uploaded,
    builds: [storeBuild(42)],
    expected: { action: "record", kind: "accepted", storeId: "asc-42", buildNumber: 42 },
  },
  {
    label: "a build whose processing failed is rejected",
    platform: uploaded,
    builds: [storeBuild(42, { state: "FAILED", inGroup: false })],
    expected: { action: "record", kind: "rejected", storeId: "asc-42", buildNumber: 42 },
  },
  {
    label: "an invalid binary is rejected",
    platform: uploaded,
    builds: [storeBuild(42, { state: "INVALID", inGroup: false })],
    expected: { action: "record", kind: "rejected", storeId: "asc-42", buildNumber: 42 },
  },
  {
    label: "a build that expired before reaching testers is rejected",
    platform: uploaded,
    builds: [storeBuild(42, { expired: true, inGroup: false })],
    expected: { action: "record", kind: "rejected", storeId: "asc-42", buildNumber: 42 },
  },
  {
    label: "a rejected build waits for a new allocation",
    platform: { ...allocated, status: "rejected" },
    builds: [storeBuild(42, { state: "FAILED", inGroup: false })],
    expected: { action: "rejected", buildNumber: 42 },
  },
  {
    label: "an accepted build stays settled",
    platform: { ...allocated, status: "accepted" },
    builds: [storeBuild(42)],
    expected: { action: "settled", buildNumber: 42 },
  },
]) {
  await test(`delivery: ${label}`, () => {
    // Arrange
    const store = parse(history(builds));

    // Act
    const decision = deliveryDecision(platform, store);

    // Assert
    assert.deepEqual(decision, expected);
  });
}

for (const { label, platform, builds, pattern } of [
  {
    label: "the platform has no allocation",
    platform: { ...allocated, status: "unallocated", buildNumber: undefined },
    builds: [],
    pattern: /no allocated build/,
  },
  {
    label: "the store already holds the number without an upload receipt",
    platform: allocated,
    builds: [storeBuild(42)],
    pattern: /without an upload receipt/,
  },
  {
    label: "the upload is not visible in App Store Connect yet",
    platform: uploaded,
    builds: [storeBuild(41)],
    pattern: /not visible/,
  },
  {
    label: "the build is still processing",
    platform: uploaded,
    builds: [storeBuild(42, { state: "PROCESSING", inGroup: false })],
    pattern: /still processing/,
  },
  {
    label: "the processed build is not yet in the internal group",
    platform: uploaded,
    builds: [storeBuild(42, { inGroup: false })],
    pattern: /not available in AgentEasel Internal/,
  },
  {
    label: "group membership cannot settle a build awaiting export compliance",
    platform: uploaded,
    builds: [storeBuild(42, { internalState: "MISSING_EXPORT_COMPLIANCE" })],
    pattern: /not available in AgentEasel Internal/,
  },
  {
    label: "the store number belongs to another version",
    platform: uploaded,
    builds: [storeBuild(42, { version: "1.3.0" })],
    pattern: /version 1\.3\.0/,
  },
  {
    label: "the store holds the number twice",
    platform: uploaded,
    builds: [storeBuild(42), storeBuild(42, { id: "asc-other", version: "1.4.0" })],
    pattern: /more than once/,
  },
  {
    label: "the upload receipt names another store ID",
    platform: { ...uploaded, uploadedStoreId: "asc-other" },
    builds: [storeBuild(42)],
    pattern: /different store ID/,
  },
]) {
  await test(`delivery fails closed when ${label}`, () => {
    // Arrange
    const store = parse(history(builds));

    // Act
    const deciding = () => deliveryDecision(platform, store);

    // Assert
    assert.throws(deciding, (error) => error.problems.some((problem) => pattern.test(problem)));
  });
}
