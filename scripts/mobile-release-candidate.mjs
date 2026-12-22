import { appendFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";

const PLATFORM_SELECTIONS = { both: ["ios", "android"], ios: ["ios"], android: ["android"] };
const SHA = /^[0-9a-f]{40}$/;
const NUMBER = "(?:0|[1-9][0-9]{0,4})";
export const MOBILE_VERSION = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}$`);
export const DESKTOP_VERSION = new RegExp(
  `^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-beta\\.[1-9][0-9]{0,8})?$`,
);
const MAX_DESKTOP_VERSIONS = 32;
const JOB_RESULTS = new Set(["success", "failure", "cancelled", "skipped"]);
const POSITIVE_INTEGER = /^[1-9][0-9]{0,15}$/;
const BUILD_NUMBER = /^(?:0|[1-9][0-9]{0,9})$/;
export const MAX_BUILD_NUMBER = 2_100_000_000;
export const CANDIDATE_SCHEMA = "agent-easel/mobile-release-candidate";

export class DispatchError extends Error {
  constructor(problems) {
    super(problems.join("\n"));
    this.problems = problems;
  }
}

function parseDesktopVersions(value) {
  const versions = value.split(",").map((version) => version.trim());
  if (versions.length > MAX_DESKTOP_VERSIONS) {
    return `supported-desktop-versions lists more than ${MAX_DESKTOP_VERSIONS} versions.`;
  }
  if (!versions.every((version) => DESKTOP_VERSION.test(version))) {
    return "supported-desktop-versions must be a comma-separated list of desktop versions X.Y.Z or X.Y.Z-beta.N.";
  }
  if (new Set(versions).size !== versions.length) {
    return "supported-desktop-versions lists a version more than once.";
  }
  return versions;
}

function parseStoreBuildNumbers(value) {
  const invalid =
    "simulated-store-build-numbers must be empty or list platform=build pairs, for example ios=41,android=1203.";
  if (value.trim() === "") return {};
  const numbers = {};
  for (const pair of value.split(",")) {
    const match = /^\s*(ios|android)=([0-9]+)\s*$/.exec(pair);
    if (!match || Object.hasOwn(numbers, match[1]) || !BUILD_NUMBER.test(match[2])) return invalid;
    const number = Number(match[2]);
    if (number > MAX_BUILD_NUMBER) return invalid;
    numbers[match[1]] = number;
  }
  return numbers;
}

export function parseDispatch(env) {
  const problems = [];
  if (env.GITHUB_EVENT_NAME !== "workflow_dispatch") {
    problems.push("Mobile Release accepts only manual workflow_dispatch runs.");
  }
  if (env.GITHUB_REF !== "refs/heads/main") {
    problems.push("Mobile Release accepts only dispatches at refs/heads/main.");
  }
  if (!SHA.test(env.GITHUB_SHA ?? "")) {
    problems.push("The dispatch event has no commit SHA.");
  }
  const mobileVersion = env.MOBILE_VERSION ?? "";
  if (!MOBILE_VERSION.test(mobileVersion) || /^0\.0\.0$/.test(mobileVersion)) {
    problems.push("mobile-version must be MAJOR.MINOR.PATCH, for example 1.4.0.");
  }
  const platforms = Object.hasOwn(PLATFORM_SELECTIONS, env.PLATFORMS ?? "")
    ? PLATFORM_SELECTIONS[env.PLATFORMS]
    : undefined;
  if (!platforms) problems.push("platforms must be both, ios or android.");
  const supportedDesktopVersions = parseDesktopVersions(env.SUPPORTED_DESKTOP_VERSIONS ?? "");
  if (typeof supportedDesktopVersions === "string") problems.push(supportedDesktopVersions);
  const storeBuildNumbers = parseStoreBuildNumbers(env.STORE_BUILD_NUMBERS ?? "");
  if (typeof storeBuildNumbers === "string") problems.push(storeBuildNumbers);
  if (problems.length > 0) throw new DispatchError(problems);
  return {
    ref: env.GITHUB_REF,
    sha: env.GITHUB_SHA,
    mobileVersion,
    platforms,
    supportedDesktopVersions,
    storeBuildNumbers,
  };
}

export function parseWorkflowRun(env) {
  const problems = [];
  const number = (name) => {
    if (POSITIVE_INTEGER.test(env[name] ?? "")) return Number(env[name]);
    problems.push(`${name} is not a workflow run number.`);
  };
  const run = {
    repository: env.GITHUB_REPOSITORY ?? "",
    workflowRef: env.GITHUB_WORKFLOW_REF ?? "",
    runId: number("GITHUB_RUN_ID"),
    runAttempt: number("GITHUB_RUN_ATTEMPT"),
    runNumber: number("GITHUB_RUN_NUMBER"),
  };
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(run.repository)) {
    problems.push("GITHUB_REPOSITORY is not owner/name.");
  }
  if (!run.workflowRef.startsWith(`${run.repository}/.github/workflows/`)) {
    problems.push("GITHUB_WORKFLOW_REF does not name a workflow of this repository.");
  }
  if (env.GITHUB_SERVER_URL !== "https://github.com") {
    problems.push("GITHUB_SERVER_URL is not https://github.com.");
  }
  if (problems.length > 0) throw new DispatchError(problems);
  run.url = `${env.GITHUB_SERVER_URL}/${run.repository}/actions/runs/${run.runId}/attempts/${run.runAttempt}`;
  return run;
}

const jobResult = (value) => (JOB_RESULTS.has(value) ? value : "missing");

function platformResult(passed, journeys) {
  if (passed === "true") return "success";
  return journeys === "success" ? "missing" : journeys;
}

function buildCandidate(dispatch, workflowRun, env) {
  const quality = jobResult(env.QUALITY_RESULT);
  const journeys = jobResult(env.JOURNEYS_RESULT);
  const passed = { ios: env.IOS_PASSED, android: env.ANDROID_PASSED };
  const platforms = Object.fromEntries(
    dispatch.platforms.map((platform) => [platform, platformResult(passed[platform], journeys)]),
  );
  const authorized =
    quality === "success" &&
    journeys === "success" &&
    dispatch.platforms.length > 0 &&
    Object.values(platforms).every((result) => result === "success");
  return {
    schema: CANDIDATE_SCHEMA,
    schemaVersion: 1,
    workflowRun,
    ref: dispatch.ref,
    sha: dispatch.sha,
    mobileVersion: dispatch.mobileVersion,
    platforms: dispatch.platforms,
    supportedDesktopVersions: dispatch.supportedDesktopVersions,
    checks: { quality, journeys: { result: journeys, platforms } },
    authorized,
    builds: Object.fromEntries(
      dispatch.platforms.map((platform) => [platform, { allocation: null, receipts: [] }]),
    ),
  };
}

export function isAuthorizedCandidate(record) {
  const { checks, platforms } = record;
  return (
    record.authorized === true &&
    checks?.quality === "success" &&
    checks.journeys?.result === "success" &&
    isDeepStrictEqual(Object.keys(checks.journeys.platforms ?? {}), platforms) &&
    platforms.every((platform) => checks.journeys.platforms[platform] === "success")
  );
}

function readCandidateJson(text) {
  let record;
  try {
    record = JSON.parse(text ?? "");
  } catch {
    throw new DispatchError(["The candidate record is not JSON."]);
  }
  if (record?.schema !== CANDIDATE_SCHEMA || record.schemaVersion !== 1) {
    throw new DispatchError([`The candidate record is not ${CANDIDATE_SCHEMA} schemaVersion 1.`]);
  }
  return record;
}

function isSameRun(run, workflowRun) {
  return ["repository", "workflowRef", "runId", "runNumber"].every(
    (field) => run?.[field] === workflowRun[field],
  );
}

function isSameDispatch(record, dispatch) {
  return (
    record.ref === dispatch.ref &&
    record.sha === dispatch.sha &&
    record.mobileVersion === dispatch.mobileVersion &&
    isDeepStrictEqual(record.platforms, dispatch.platforms) &&
    isDeepStrictEqual(record.supportedDesktopVersions, dispatch.supportedDesktopVersions)
  );
}

function hasNoBuildData(record) {
  return (
    isDeepStrictEqual(Object.keys(record.builds ?? {}), record.platforms) &&
    record.platforms.every((platform) =>
      isDeepStrictEqual(record.builds[platform], { allocation: null, receipts: [] }),
    )
  );
}

export function parseCandidateRecord(text, dispatch, workflowRun) {
  const record = readCandidateJson(text);
  const problems = [];
  if (!isSameRun(record.workflowRun, workflowRun)) {
    problems.push("The candidate record comes from a different workflow run.");
  }
  if (!isSameDispatch(record, dispatch)) {
    problems.push("The candidate record does not match this dispatch.");
  } else if (!isAuthorizedCandidate(record)) {
    problems.push("The candidate record is not authorized by successful required checks.");
  } else if (!hasNoBuildData(record)) {
    problems.push("The candidate record already carries build data.");
  }
  if (problems.length > 0) throw new DispatchError(problems);
  return record;
}

function candidateSummary(candidate) {
  const rows = [
    ["Quality", candidate.checks.quality],
    ["Phone journeys", candidate.checks.journeys.result],
    ...Object.entries(candidate.checks.journeys.platforms).map(([platform, result]) => [
      `Phone journeys on ${platform}`,
      result,
    ]),
  ];
  return [
    `## Mobile release candidate ${candidate.mobileVersion}`,
    "",
    `- Commit: \`${candidate.sha}\` (${candidate.ref})`,
    `- Platforms: ${candidate.platforms.join(", ")}`,
    `- Supported desktop versions: ${candidate.supportedDesktopVersions.join(", ")}`,
    `- Workflow run: ${candidate.workflowRun.url}`,
    `- Authorized for a later stage: ${candidate.authorized ? "yes" : "no"}`,
    "",
    "| Required check | Result |",
    "| --- | --- |",
    ...rows.map(([check, result]) => `| ${check} | ${result} |`),
    "",
  ].join("\n");
}

export function writeOutputs(outputs) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    Object.entries(outputs)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(""),
  );
}

function main([command, recordPath]) {
  const env = process.env;
  const dispatch = parseDispatch(env);
  if (command === "dispatch") {
    writeOutputs({
      sha: dispatch.sha,
      "mobile-version": dispatch.mobileVersion,
      platforms: JSON.stringify(dispatch.platforms),
      ios: String(dispatch.platforms.includes("ios")),
      android: String(dispatch.platforms.includes("android")),
      "supported-desktop-versions": JSON.stringify(dispatch.supportedDesktopVersions),
    });
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `Validating mobile ${dispatch.mobileVersion} for ${dispatch.platforms.join(", ")} at \`${dispatch.sha}\`.\n`,
    );
    return;
  }
  if (command !== "record" || !recordPath) {
    throw new DispatchError(["Usage: mobile-release-candidate.mjs dispatch | record <path>"]);
  }
  if (env.SOURCE_SHA !== dispatch.sha) {
    throw new DispatchError(["The candidate SHA differs from the SHA frozen at dispatch."]);
  }
  const candidate = buildCandidate(dispatch, parseWorkflowRun(env), env);
  writeFileSync(recordPath, `${JSON.stringify(candidate, null, 2)}\n`);
  writeOutputs({ authorized: String(candidate.authorized), record: JSON.stringify(candidate) });
  appendFileSync(env.GITHUB_STEP_SUMMARY, candidateSummary(candidate));
}

export async function runAsEntry(moduleUrl, command) {
  if (!process.argv[1] || moduleUrl !== pathToFileURL(process.argv[1]).href) return;
  try {
    await command(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof DispatchError)) throw error;
    for (const problem of error.problems) console.log(`::error::${problem}`);
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## Mobile Release rejected\n\n${error.problems.map((problem) => `- ${problem}`).join("\n")}\n`,
    );
    process.exitCode = 1;
  }
}

await runAsEntry(import.meta.url, main);
