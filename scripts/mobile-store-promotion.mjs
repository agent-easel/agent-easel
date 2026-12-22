import { readFileSync } from "node:fs";
import {
  CANDIDATE_SCHEMA,
  DESKTOP_VERSION,
  DispatchError,
  MAX_BUILD_NUMBER,
  MOBILE_VERSION,
  isAuthorizedCandidate,
} from "./mobile-release-candidate.mjs";

const platformsByStore = { "app-store": "ios", "google-play": "android" };
const fullSha = /^[0-9a-f]{40}$/;
const artifactDigest = /^[0-9a-f]{64}$/;
const storeIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const validNumber = (value) => Number.isSafeInteger(value) && value > 0;
const matches = (pattern, value) => typeof value === "string" && pattern.test(value);

function requireEvidence(condition, message) {
  if (!condition) throw new DispatchError([message]);
}

function validateCandidate(candidate, platform) {
  requireEvidence(
    candidate?.schema === CANDIDATE_SCHEMA && candidate.schemaVersion === 1,
    "A version 1 mobile release candidate is required.",
  );
  const { platforms, sha, mobileVersion, workflowRun, ref } = candidate;
  requireEvidence(
    Array.isArray(platforms) &&
      platforms.includes(platform) &&
      new Set(platforms).size === platforms.length &&
      platforms.every((value) => value === "ios" || value === "android") &&
      isAuthorizedCandidate(candidate),
    "The selected platform needs a candidate with successful required checks.",
  );
  requireEvidence(
    ref === "refs/heads/main" &&
      matches(fullSha, sha) &&
      matches(MOBILE_VERSION, mobileVersion) &&
      mobileVersion !== "0.0.0",
    "The candidate needs a main commit and valid mobile version.",
  );
  const { repository, workflowRef, runId, runAttempt, runNumber, url } = workflowRun ?? {};
  requireEvidence(
    matches(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, repository) &&
      workflowRef === `${repository}/.github/workflows/mobile-release.yml@refs/heads/main` &&
      [runId, runAttempt, runNumber].every(validNumber) &&
      url === `https://github.com/${repository}/actions/runs/${runId}/attempts/${runAttempt}`,
    "The candidate needs a valid Mobile Release workflow run.",
  );
}

function selectedReceipts(candidate, platform) {
  const { allocation, receipts } = candidate.builds?.[platform] ?? {};
  const { buildNumber, runAttempt } = allocation ?? {};
  requireEvidence(
    validNumber(buildNumber) && buildNumber <= MAX_BUILD_NUMBER && validNumber(runAttempt),
    "The selected platform needs a valid build allocation.",
  );
  requireEvidence(
    candidate.workflowRun.runAttempt <= runAttempt,
    "The candidate attempt must be at or before the selected build allocation attempt.",
  );
  requireEvidence(
    Array.isArray(receipts) &&
      receipts.every(
        (entry) => validNumber(entry?.buildNumber) && entry.buildNumber <= buildNumber,
      ),
    "The selected platform has an invalid receipt history.",
  );
  const current = receipts.filter((entry) => entry.buildNumber === buildNumber);
  requireEvidence(
    current.length === 2 && current[0].kind === "uploaded" && current[1].kind === "accepted",
    "The selected build needs one uploaded receipt followed by one accepted receipt.",
  );
  const [uploaded, accepted] = current;
  requireEvidence(
    !Object.hasOwn(accepted, "artifactSha256") && !Object.hasOwn(accepted, "symbols"),
    "An accepted receipt carries no artifact checksum or symbols.",
  );
  requireEvidence(
    [uploaded.runAttempt, accepted.runAttempt].every(validNumber) &&
      runAttempt <= uploaded.runAttempt &&
      uploaded.runAttempt <= accepted.runAttempt &&
      matches(artifactDigest, uploaded.artifactSha256),
    "The selected build needs matching receipt attempts and an artifact digest.",
  );
  return { buildNumber, uploaded, accepted };
}

function checkStoreIdentifier(platform, { buildNumber, uploaded, accepted }) {
  requireEvidence(
    matches(storeIdPattern, accepted.storeId) &&
      (uploaded.storeId === null ||
        uploaded.storeId === undefined ||
        uploaded.storeId === accepted.storeId),
    "The uploaded and accepted receipts need a consistent store identifier.",
  );
  requireEvidence(
    platform !== "android" || accepted.storeId === String(buildNumber),
    "The Play store identifier must be the allocated version code.",
  );
}

function bindsBuild(attestation, build) {
  return Object.entries(build).every(([key, value]) => attestation?.build?.[key] === value);
}

function checkRehearsal(rehearsal, build, supported) {
  requireEvidence(
    bindsBuild(rehearsal, build) && rehearsal.verdict === "passed",
    "A passing physical beta rehearsal (#839) is required for the selected build.",
  );
  const rehearsed = rehearsal.desktopVersions;
  requireEvidence(
    Array.isArray(supported) &&
      supported.length > 0 &&
      Array.isArray(rehearsed) &&
      supported.every(
        (version) => matches(DESKTOP_VERSION, version) && rehearsed.includes(version),
      ),
    "The physical beta rehearsal must cover the candidate's supported desktop versions.",
  );
}

function checkStoreEvidence({ rehearsal, readiness, approval } = {}, build, supported) {
  checkRehearsal(rehearsal, build, supported);
  requireEvidence(
    bindsBuild(readiness, build) &&
      readiness.listingApproved === true &&
      readiness.reviewerAccessVerified === true,
    "Approved listing and verified reviewer access (#836) are required for the selected build.",
  );
  requireEvidence(
    bindsBuild(approval, build) &&
      approval.decision === "approve-public-promotion" &&
      typeof approval.owner === "string" &&
      approval.owner.trim().length > 0,
    "Explicit release owner approval for public promotion of the selected build is required.",
  );
}

function readEvidence(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new DispatchError(["The evidence file could not be read as JSON."]);
  }
}

function main([store, path, ...extra]) {
  requireEvidence(
    Object.hasOwn(platformsByStore, store) && path && extra.length === 0,
    "Usage: node scripts/mobile-store-promotion.mjs <app-store|google-play> <evidence.json>",
  );
  const platform = platformsByStore[store];
  const { candidate, stores } = readEvidence(path) ?? {};
  validateCandidate(candidate, platform);
  const receipts = selectedReceipts(candidate, platform);
  checkStoreIdentifier(platform, receipts);
  const { buildNumber, uploaded, accepted } = receipts;
  const { sha, mobileVersion, workflowRun, supportedDesktopVersions } = candidate;
  const { repository, runId } = workflowRun;
  const build = {
    store,
    repository,
    runId,
    uploadAttempt: uploaded.runAttempt,
    sha,
    mobileVersion,
    buildNumber,
    storeId: accepted.storeId,
    artifactSha256: uploaded.artifactSha256,
  };
  checkStoreEvidence(stores?.[store] ?? undefined, build, supportedDesktopVersions);
  console.log(
    JSON.stringify({
      store,
      mobileVersion,
      buildNumber,
      storeId: build.storeId,
      sha,
      runId,
      approval: "approved",
    }),
  );
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(
    error instanceof DispatchError ? error.message : "The promotion evidence is invalid.",
  );
  process.exitCode = 1;
}
