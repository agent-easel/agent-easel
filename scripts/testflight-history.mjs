import { DispatchError, MAX_BUILD_NUMBER } from "./mobile-release-candidate.mjs";

export const HISTORY_SCHEMA = "agent-easel/testflight-history";
export const BUNDLE_ID = "app.agenteasel.mobile";
const INTERNAL_GROUP = "AgentEasel Internal";
const STATES = new Set(["PROCESSING", "FAILED", "INVALID", "VALID"]);
const STORE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const VERSION = /^[0-9]{1,5}(?:\.[0-9]{1,5}){0,2}$/;

function buildProblems(build, index) {
  const label = `Store build ${index + 1}`;
  const problems = [];
  if (!STORE_ID.test(build?.id ?? "")) problems.push(`${label} has no store ID.`);
  if (!VERSION.test(build?.version ?? "")) problems.push(`${label} has no version.`);
  const number = build?.buildNumber;
  if (!Number.isInteger(number) || number < 1 || number > MAX_BUILD_NUMBER) {
    problems.push(`${label} has no numeric build number.`);
  }
  if (!STATES.has(build?.state)) problems.push(`${label} has an unknown processing state.`);
  if (typeof build?.expired !== "boolean" || typeof build?.inGroup !== "boolean") {
    problems.push(`${label} does not state expiry and group membership.`);
  }
  return problems;
}

export function parseStoreHistory(text) {
  let history;
  try {
    history = JSON.parse(text ?? "");
  } catch {
    throw new DispatchError(["The App Store Connect history is not JSON."]);
  }
  const problems = [];
  if (history?.schema !== HISTORY_SCHEMA || history.schemaVersion !== 1) {
    problems.push(`The App Store Connect history is not ${HISTORY_SCHEMA} schemaVersion 1.`);
  }
  if (history?.bundleId !== BUNDLE_ID) {
    problems.push(`The App Store Connect history does not describe ${BUNDLE_ID}.`);
  }
  const group = history?.group;
  if (
    !STORE_ID.test(group?.id ?? "") ||
    group.name !== INTERNAL_GROUP ||
    group.internal !== true ||
    group.automatic !== true
  ) {
    problems.push(`${INTERNAL_GROUP} is not an internal group with automatic distribution.`);
  }
  if (!Array.isArray(history?.builds)) {
    problems.push("The App Store Connect history lists no builds.");
  } else {
    problems.push(...history.builds.flatMap(buildProblems));
  }
  if (problems.length > 0) throw new DispatchError(problems);
  return history;
}

export function storeBuildMark(history) {
  return history.builds.reduce((mark, build) => Math.max(mark, build.buildNumber), 0);
}

function blocked(problem) {
  return new DispatchError([problem]);
}

function storeVerdict(match, label) {
  if (match.state === "PROCESSING") {
    return blocked(`${label} is still processing in App Store Connect; re-run this job later.`);
  }
  if (match.state === "FAILED" || match.state === "INVALID" || match.expired) {
    return { kind: "rejected" };
  }
  if (!match.inGroup || match.internalState !== "IN_BETA_TESTING") {
    return blocked(
      `${label} is processed but not available in ${INTERNAL_GROUP} yet; re-run this job later.`,
    );
  }
  return { kind: "accepted" };
}

export function deliveryDecision(
  { status, buildNumber, mobileVersion, uploadedStoreId = null },
  history,
) {
  if (status === "unallocated" || !buildNumber) {
    throw blocked("iOS has no allocated build number to deliver.");
  }
  const label = `iOS build ${buildNumber}`;
  if (status === "accepted") return { action: "settled", buildNumber };
  if (status === "rejected") return { action: "rejected", buildNumber };
  const matches = history.builds.filter((build) => build.buildNumber === buildNumber);
  if (matches.length > 1) {
    throw blocked(`App Store Connect holds ${label} more than once; reconcile it by hand.`);
  }
  const [match] = matches;
  if (match && match.version !== mobileVersion) {
    throw blocked(`App Store Connect holds ${label} under version ${match.version}.`);
  }
  if (status === "allocated") {
    if (match) {
      throw blocked(
        `App Store Connect holds ${label} without an upload receipt; an earlier attempt may have been cancelled after acceptance. Reconcile it by hand.`,
      );
    }
    return { action: "upload", buildNumber };
  }
  if (!match) {
    throw blocked(
      `${label} was uploaded but is not visible in App Store Connect; re-run this job later. A new dispatch is a new candidate.`,
    );
  }
  if (uploadedStoreId && uploadedStoreId !== match.id) {
    throw blocked(`${label} was uploaded under a different store ID than App Store Connect shows.`);
  }
  const verdict = storeVerdict(match, label);
  if (verdict instanceof DispatchError) throw verdict;
  return { action: "record", kind: verdict.kind, storeId: match.id, buildNumber };
}
