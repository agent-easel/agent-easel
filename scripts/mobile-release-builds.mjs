import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  DispatchError,
  MAX_BUILD_NUMBER,
  parseCandidateRecord,
  parseDispatch,
  parseWorkflowRun,
  runAsEntry,
  writeOutputs,
} from "./mobile-release-candidate.mjs";
import { deliveryDecision, parseStoreHistory, storeBuildMark } from "./testflight-history.mjs";

export const STATE_REF = "refs/heads/mobile-release-state";
const STATE_FILE = "mobile-release.json";
const STATE_SCHEMA = "agent-easel/mobile-release-state";
const UPDATE_ATTEMPTS = 25;
const ENVIRONMENT_NAME = /^[A-Za-z0-9._-]{1,255}$/;
const BUILD_NUMBER = /^[1-9][0-9]{0,9}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const SYMBOL_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;
const STORE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_SYMBOLS = 16;
const COMMITTER = {
  GIT_AUTHOR_NAME: "github-actions[bot]",
  GIT_AUTHOR_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
  GIT_COMMITTER_NAME: "github-actions[bot]",
  GIT_COMMITTER_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
};

const PLATFORMS = ["ios", "android"];

function emptyState() {
  return {
    schema: STATE_SCHEMA,
    schemaVersion: 1,
    buildNumbers: { ios: 0, android: 0 },
    observedStoreBuildNumbers: { ios: 0, android: 0 },
    candidates: {},
  };
}

function storeMarksFromAllocations(candidates) {
  const marks = { ios: 0, android: 0 };
  for (const record of Object.values(candidates)) {
    for (const [platform, build] of Object.entries(record.builds ?? {})) {
      const allocations = [
        build.allocation,
        ...build.receipts
          .filter((entry) => entry.kind === "superseded")
          .map((entry) => entry.allocation),
      ];
      for (const allocation of allocations) {
        marks[platform] = Math.max(marks[platform] ?? 0, allocation?.storeBuildNumber ?? 0);
      }
    }
  }
  return marks;
}

function parseState(text) {
  const state = JSON.parse(text);
  if (state?.schema !== STATE_SCHEMA || state.schemaVersion !== 1) {
    throw new DispatchError([`${STATE_REF} holds an unsupported mobile release state.`]);
  }
  state.observedStoreBuildNumbers ??= storeMarksFromAllocations(state.candidates);
  const marks = state.observedStoreBuildNumbers;
  if (!PLATFORMS.every((platform) => Number.isInteger(marks[platform]) && marks[platform] >= 0)) {
    throw new DispatchError([`${STATE_REF} holds invalid observed store build numbers.`]);
  }
  return state;
}

class GitError extends Error {}

function runGit(gitDir, env, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["--git-dir", gitDir, ...args], {
      env,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let unwrittenInput;
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (status) => {
      const failure = stderr.trim().replace(/\s+/g, " ");
      if (status !== 0) reject(new GitError(`git ${args[0]} failed: ${failure}`));
      else if (unwrittenInput) {
        reject(
          new GitError(
            `git ${args[0]} failed: its input was not written (${unwrittenInput.code}).`,
          ),
        );
      } else resolve(stdout.trim());
    });
    if (input !== undefined) {
      child.stdin.on("error", (error) => (unwrittenInput = error));
      child.stdin.end(input);
    }
  });
}

export function gitStateStore({ remote, env = {} }) {
  const gitDir = mkdtempSync(join(tmpdir(), "mobile-release-state-"));
  const gitEnv = {
    PATH: process.env.PATH,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    ...COMMITTER,
    ...env,
  };
  const ready = runGit(gitDir, gitEnv, ["init", "--bare", "-q"]);
  const git = async (args, input) => {
    await ready;
    return runGit(gitDir, gitEnv, args, input);
  };
  const remoteTip = async () => {
    const listing = await git(["ls-remote", remote, STATE_REF]);
    const line = listing.split("\n").find((entry) => entry.endsWith(`\t${STATE_REF}`));
    return line ? line.slice(0, line.indexOf("\t")) : null;
  };
  return {
    async read() {
      if ((await remoteTip()) === null) return { tip: null, state: emptyState() };
      await git(["fetch", "-q", "--no-tags", remote, `+${STATE_REF}:refs/state`]);
      const tip = await git(["rev-parse", "refs/state"]);
      return { tip, state: parseState(await git(["show", `${tip}:${STATE_FILE}`])) };
    },
    async write(tip, state, message) {
      const blob = await git(
        ["hash-object", "-w", "--stdin"],
        `${JSON.stringify(state, null, 2)}\n`,
      );
      const config = await git(
        ["hash-object", "-w", "--stdin"],
        '{"git":{"deploymentEnabled":false}}\n',
      );
      const landing = await git(["mktree"], `100644 blob ${config}\tvercel.json\n`);
      const apps = await git(["mktree"], `040000 tree ${landing}\tlanding\n`);
      const tree = await git(
        ["mktree"],
        `040000 tree ${apps}\tapps\n100644 blob ${blob}\t${STATE_FILE}\n`,
      );
      const parents = tip ? ["-p", tip] : [];
      const commit = await git(["commit-tree", "--no-gpg-sign", tree, ...parents, "-m", message]);
      try {
        const report = await git([
          "push",
          "--porcelain",
          `--force-with-lease=${STATE_REF}:${tip ?? ""}`,
          remote,
          `${commit}:${STATE_REF}`,
        ]);
        return report.split("\n").some((line) => {
          const [flag, refs] = line.split("\t");
          const createdOrFastForwarded = flag === "*" || flag === " ";
          return createdOrFastForwarded && refs?.endsWith(`:${STATE_REF}`);
        });
      } catch (error) {
        if ((await remoteTip()) !== tip) return false;
        throw error;
      }
    },
    close() {
      rmSync(gitDir, { recursive: true, force: true });
    },
  };
}

async function updateState(store, change) {
  for (let attempt = 0; attempt < UPDATE_ATTEMPTS; attempt++) {
    const { tip, state } = await store.read();
    const result = change(structuredClone(state));
    if (!result.changed) return result;
    if (await store.write(tip, result.state, result.message)) return result;
  }
  throw new DispatchError([`${STATE_REF} kept changing during the update; run it again.`]);
}

function platformStatus(build) {
  if (!build.allocation) return "unallocated";
  const kinds = new Set(
    build.receipts
      .filter((receipt) => receipt.buildNumber === build.allocation.buildNumber)
      .map((receipt) => receipt.kind),
  );
  return ["accepted", "rejected", "uploaded"].find((kind) => kinds.has(kind)) ?? "allocated";
}

function candidateIdentity(record) {
  const { repository, workflowRef, runId, runNumber } = record.workflowRun;
  return {
    workflowRun: { repository, workflowRef, runId, runNumber },
    ref: record.ref,
    sha: record.sha,
    mobileVersion: record.mobileVersion,
    platforms: record.platforms,
    supportedDesktopVersions: record.supportedDesktopVersions,
  };
}

function isSameRelease(stored, record) {
  return stored.sha === record.sha && stored.mobileVersion === record.mobileVersion;
}

function requireUniqueIosDelivery(state, record) {
  const runId = String(record.workflowRun.runId);
  for (const [otherRunId, other] of Object.entries(state.candidates)) {
    const build = other.builds?.ios;
    if (otherRunId === runId || !build || !isSameRelease(other, record)) continue;
    const status = platformStatus(build);
    if (status === "accepted" || status === "uploaded") {
      throw new DispatchError([
        `ios build ${build.allocation.buildNumber} of run ${otherRunId} already delivered commit ${record.sha} as ${record.mobileVersion} (${status}).`,
      ]);
    }
  }
}

const SUPERSEDE_REASONS = { uploaded: "rebuilt", rejected: "rejected", allocated: "store-ahead" };

function raiseObservedStoreMarks(state, storeBuildNumbers) {
  const raised = [];
  for (const platform of PLATFORMS) {
    const observed = storeBuildNumbers[platform] ?? 0;
    if (observed > state.observedStoreBuildNumbers[platform]) {
      state.observedStoreBuildNumbers[platform] = observed;
      raised.push(`${platform} store ${observed}`);
    }
  }
  return raised;
}

function reconcilePlatform(state, build, platform, { record, runAttempt, approvedBy }) {
  const status = platformStatus(build);
  const current = build.allocation?.buildNumber;
  const storeMark = state.observedStoreBuildNumbers[platform];
  if (status === "accepted") return { outcome: "accepted", buildNumber: current };
  if (status === "allocated" && storeMark < current) {
    return { outcome: "reused", buildNumber: current };
  }
  if (platform === "ios") {
    if (status === "uploaded") {
      throw new DispatchError([
        `iOS build ${current} has an unsettled upload. Reconcile before allocating.`,
      ]);
    }
    requireUniqueIosDelivery(state, record);
  }
  const previousBuildNumber = state.buildNumbers[platform];
  const buildNumber = Math.max(previousBuildNumber, storeMark) + 1;
  if (buildNumber > MAX_BUILD_NUMBER) {
    throw new DispatchError([`${platform} has no build number left below ${MAX_BUILD_NUMBER}.`]);
  }
  const reason = SUPERSEDE_REASONS[status];
  if (reason) {
    build.receipts.push({
      kind: "superseded",
      buildNumber: current,
      runAttempt,
      reason,
      allocation: build.allocation,
    });
  }
  build.allocation = {
    buildNumber,
    runAttempt,
    previousBuildNumber,
    storeBuildNumber: storeMark === 0 ? null : storeMark,
    approvedBy,
  };
  state.buildNumbers[platform] = buildNumber;
  return reason
    ? { outcome: "reallocated", buildNumber, reason, supersedes: current }
    : { outcome: "allocated", buildNumber };
}

export function allocateBuilds({ store, candidate, runAttempt, storeBuildNumbers, approvedBy }) {
  const runId = String(candidate.workflowRun.runId);
  return updateState(store, (state) => {
    const stored = state.candidates[runId];
    if (stored && !isDeepStrictEqual(candidateIdentity(stored), candidateIdentity(candidate))) {
      throw new DispatchError([`Run ${runId} already allocated builds for a different candidate.`]);
    }
    const record = stored ?? structuredClone(candidate);
    state.candidates[runId] = record;
    const observed = raiseObservedStoreMarks(state, storeBuildNumbers);
    const outcomes = Object.fromEntries(
      record.platforms.map((platform) => [
        platform,
        reconcilePlatform(state, record.builds[platform], platform, {
          record,
          runAttempt,
          approvedBy,
        }),
      ]),
    );
    const assigned = Object.entries(outcomes)
      .filter(([, { outcome }]) => outcome === "allocated" || outcome === "reallocated")
      .map(([platform, { buildNumber }]) => `${platform} ${buildNumber}`);
    const changes = [...assigned, ...observed];
    return {
      changed: changes.length > 0,
      state,
      message: `Allocate mobile builds for run ${runId} attempt ${runAttempt}: ${changes.join(", ")}`,
      record,
      outcomes,
    };
  });
}

function receiptEntry(receipt, runAttempt) {
  const base = { kind: receipt.kind, buildNumber: receipt.buildNumber, runAttempt };
  if (receipt.kind === "uploaded") {
    return {
      ...base,
      artifactSha256: receipt.artifactSha256,
      symbols: receipt.symbols ?? [],
      storeId: receipt.storeId ?? null,
    };
  }
  if (receipt.kind === "accepted") return { ...base, storeId: receipt.storeId };
  return { ...base, storeId: receipt.storeId ?? null };
}

const withoutAttempt = ({ runAttempt: _attempt, ...entry }) => entry;

function checkReceipt(build, entry, label) {
  const { kind, buildNumber } = entry;
  const status = platformStatus(build);
  if (status === "accepted" || status === "rejected") {
    throw new DispatchError([`${label} is already ${status}; it takes no further receipts.`]);
  }
  const uploaded = build.receipts.find(
    (receipt) => receipt.kind === "uploaded" && receipt.buildNumber === buildNumber,
  );
  if (kind === "uploaded" && uploaded) {
    throw new DispatchError([
      `${label} already has an uploaded artifact; a rebuilt artifact needs a new build number from allocation.`,
    ]);
  }
  if (kind !== "uploaded" && !uploaded) {
    throw new DispatchError([`${label} has no uploaded artifact to be ${kind}.`]);
  }
  if (
    kind !== "uploaded" &&
    uploaded.storeId &&
    entry.storeId &&
    uploaded.storeId !== entry.storeId
  ) {
    throw new DispatchError([`${label} was uploaded under a different store ID.`]);
  }
}

export function recordReceipt({ store, runId, runAttempt, platform, receipt }) {
  return updateState(store, (state) => {
    const record = state.candidates[String(runId)];
    if (!record) throw new DispatchError([`Run ${runId} has no allocated mobile builds.`]);
    if (!record.platforms.includes(platform)) {
      throw new DispatchError([`Run ${runId} did not select ${platform}.`]);
    }
    const build = record.builds[platform];
    const label = `${platform} build ${receipt.buildNumber} of run ${runId}`;
    if (build.allocation?.buildNumber !== receipt.buildNumber) {
      throw new DispatchError([
        `${label} is not the current allocation (${build.allocation?.buildNumber ?? "none"}).`,
      ]);
    }
    const entry = receiptEntry(receipt, runAttempt);
    const repeated = build.receipts.some((existing) =>
      isDeepStrictEqual(withoutAttempt(existing), withoutAttempt(entry)),
    );
    if (repeated) return { changed: false, state, record };
    checkReceipt(build, entry, label);
    if (platform === "ios" && entry.kind === "uploaded") requireUniqueIosDelivery(state, record);
    build.receipts.push(entry);
    return {
      changed: true,
      state,
      message: `Record ${entry.kind} receipt for ${platform} build ${entry.buildNumber} of run ${runId} attempt ${runAttempt}`,
      record,
    };
  });
}

function iosDelivery(record, build) {
  const status = platformStatus(build);
  const buildNumber = build.allocation?.buildNumber;
  const uploaded = build.receipts.find(
    (receipt) => receipt.kind === "uploaded" && receipt.buildNumber === buildNumber,
  );
  return {
    status,
    buildNumber,
    mobileVersion: record.mobileVersion,
    uploadedStoreId: uploaded?.storeId ?? null,
  };
}

export function reconcileDelivery({ store, runId, runAttempt, history }) {
  return updateState(store, (state) => {
    const record = state.candidates[String(runId)];
    const build = record?.builds?.ios;
    if (!build?.allocation) return { changed: false, state, decision: { action: "unallocated" } };
    const decision = deliveryDecision(iosDelivery(record, build), history);
    if (decision.action === "upload") requireUniqueIosDelivery(state, record);
    if (decision.action !== "record") return { changed: false, state, decision };
    const entry = receiptEntry(
      { kind: decision.kind, buildNumber: decision.buildNumber, storeId: decision.storeId },
      runAttempt,
    );
    checkReceipt(build, entry, `ios build ${decision.buildNumber} of run ${runId}`);
    build.receipts.push(entry);
    return {
      changed: true,
      state,
      decision,
      message: `Record ${entry.kind} receipt from App Store Connect for ios build ${entry.buildNumber} of run ${runId} attempt ${runAttempt}`,
    };
  });
}

function environmentProblems(settings, environment) {
  const problems = [];
  if (settings?.name !== environment || !Number.isInteger(settings.id)) {
    problems.push(`The ${environment} environment does not exist.`);
  }
  const reviewers = (settings?.protection_rules ?? []).some(
    (rule) => rule?.type === "required_reviewers" && rule.reviewers?.length > 0,
  );
  if (!reviewers) problems.push(`The ${environment} environment has no required reviewers.`);
  const branchPolicy = settings?.deployment_branch_policy;
  if (branchPolicy?.custom_branch_policies !== true || branchPolicy.protected_branches !== false) {
    problems.push(
      `The ${environment} environment does not limit deployments to selected branches.`,
    );
  }
  return problems;
}

function allowsOnlyMain(policies) {
  const rules = Array.isArray(policies?.branch_policies) ? policies.branch_policies : [];
  return (
    policies?.total_count === 1 &&
    rules.length === 1 &&
    rules[0]?.name === "main" &&
    rules[0].type === "branch"
  );
}

function approversOf(approvals, settings) {
  const approvers = (Array.isArray(approvals) ? approvals : [])
    .filter(
      (approval) =>
        approval?.state === "approved" &&
        approval.environments?.some(
          (entry) => entry?.id === settings.id && entry.name === settings.name,
        ),
    )
    .map((approval) => String(approval.user?.login ?? "unknown"));
  return [...new Set(approvers)];
}

export async function verifyApproval({ read, repository, runId, environment }) {
  const repo = `repos/${repository}`;
  const name = encodeURIComponent(environment);
  const fetch = async (path, subject) => {
    try {
      return await read(path);
    } catch {
      throw new DispatchError([`Could not read ${subject}, so approval cannot be established.`]);
    }
  };
  const settings = await fetch(`${repo}/environments/${name}`, `the ${environment} environment`);
  const problems = environmentProblems(settings, environment);
  if (problems.length > 0) throw new DispatchError(problems);
  const policies = await fetch(
    `${repo}/environments/${name}/deployment-branch-policies?per_page=100`,
    `the ${environment} deployment branch rules`,
  );
  if (!allowsOnlyMain(policies)) {
    throw new DispatchError([
      `The ${environment} environment must allow deployments only from main.`,
    ]);
  }
  const approvals = await fetch(
    `${repo}/actions/runs/${runId}/approvals`,
    `the reviews of run ${runId}`,
  );
  const approvers = approversOf(approvals, settings);
  if (approvers.length === 0) {
    throw new DispatchError([
      `No reviewer approved the ${environment} environment for run ${runId}.`,
    ]);
  }
  return { environment, approvers };
}

function parseBuildNumber(value) {
  const number = BUILD_NUMBER.test(value ?? "") ? Number(value) : 0;
  return number > 0 && number <= MAX_BUILD_NUMBER ? number : undefined;
}

function parseSymbols(value) {
  return (value ?? "").trim() === "" ? [] : value.split(",").map((entry) => entry.trim());
}

const RECEIPT_EVIDENCE = {
  uploaded: ({ artifactSha256 }) =>
    SHA256.test(artifactSha256)
      ? []
      : ["An uploaded receipt needs RECEIPT_ARTIFACT_SHA256 as lowercase hex SHA-256."],
  accepted: ({ artifactSha256, symbols, storeId }) => [
    ...(artifactSha256 || symbols.length > 0
      ? ["An accepted receipt carries no artifact checksum or symbols."]
      : []),
    ...(storeId ? [] : ["An accepted receipt needs RECEIPT_STORE_ID."]),
  ],
  rejected: ({ artifactSha256, symbols }) =>
    artifactSha256 || symbols.length > 0
      ? ["A rejected receipt carries no artifact checksum or symbols."]
      : [],
};

function evidenceProblems(kind, evidence) {
  const { symbols, storeId } = evidence;
  return [
    ...(RECEIPT_EVIDENCE[kind]?.(evidence) ?? []),
    ...(symbols.length <= MAX_SYMBOLS && symbols.every((value) => SYMBOL_REFERENCE.test(value))
      ? []
      : [`RECEIPT_SYMBOLS must list at most ${MAX_SYMBOLS} symbol references.`]),
    ...(storeId === "" || STORE_ID.test(storeId) ? [] : ["RECEIPT_STORE_ID is not a store ID."]),
  ];
}

function parseReceipt(env, platforms) {
  const kind = env.RECEIPT_KIND ?? "";
  const platform = env.RECEIPT_PLATFORM ?? "";
  const buildNumber = parseBuildNumber(env.RECEIPT_BUILD_NUMBER);
  const evidence = {
    artifactSha256: env.RECEIPT_ARTIFACT_SHA256 ?? "",
    symbols: parseSymbols(env.RECEIPT_SYMBOLS),
    storeId: env.RECEIPT_STORE_ID ?? "",
  };
  const problems = [
    ...(Object.hasOwn(RECEIPT_EVIDENCE, kind)
      ? []
      : ["RECEIPT_KIND must be uploaded, accepted or rejected."]),
    ...(platforms.includes(platform) ? [] : ["RECEIPT_PLATFORM must be a selected platform."]),
    ...(buildNumber ? [] : ["RECEIPT_BUILD_NUMBER must be a positive build number."]),
    ...evidenceProblems(kind, evidence),
  ];
  if (problems.length > 0) throw new DispatchError(problems);
  const { artifactSha256, symbols, storeId } = evidence;
  return {
    platform,
    receipt: {
      kind,
      buildNumber,
      ...(artifactSha256 ? { artifactSha256 } : {}),
      ...(symbols.length > 0 ? { symbols } : {}),
      ...(storeId ? { storeId } : {}),
    },
  };
}

function gitAuthEnv(token) {
  const credential = Buffer.from(`x-access-token:${token}`).toString("base64");
  console.log(`::add-mask::${credential}`);
  return {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${credential}`,
  };
}

function allocationSummary(record, outcomes, approval, runAttempt) {
  const describe = ({ outcome, reason, supersedes }) =>
    reason ? `${outcome} (${reason}, supersedes ${supersedes})` : outcome;
  return [
    `## Mobile build numbers for run ${record.workflowRun.runId} attempt ${runAttempt}`,
    "",
    `- Commit: \`${record.sha}\``,
    `- Mobile version: ${record.mobileVersion}`,
    `- Approved by: ${approval.approvers.join(", ")} (${approval.environment})`,
    `- State: \`${STATE_REF}\``,
    "",
    "| Platform | Build number | Outcome |",
    "| --- | --- | --- |",
    ...Object.entries(outcomes).map(
      ([platform, outcome]) => `| ${platform} | ${outcome.buildNumber} | ${describe(outcome)} |`,
    ),
    "",
  ].join("\n");
}

function iosStoreHistory(env, dispatch, command) {
  const needed = command === "reconcile" || dispatch.platforms.includes("ios");
  if (command === "receipt" || command === "claim" || !needed) return undefined;
  if (command === "reconcile" && !dispatch.platforms.includes("ios")) {
    throw new DispatchError(["Reconciling TestFlight delivery needs ios among the platforms."]);
  }
  if (Object.hasOwn(dispatch.storeBuildNumbers, "ios")) {
    throw new DispatchError([
      "iOS store build numbers come from App Store Connect; remove ios from simulated-store-build-numbers.",
    ]);
  }
  if (!env.IOS_STORE_HISTORY) {
    throw new DispatchError(["IOS_STORE_HISTORY is required for an iOS release."]);
  }
  return parseStoreHistory(env.IOS_STORE_HISTORY);
}

function reconcileSummary({ action, kind, buildNumber }) {
  if (action === "unallocated") return "No iOS build number is allocated yet.\n";
  if (action === "record")
    return `Recorded ${kind} receipt for ios build ${buildNumber} from App Store Connect.\n`;
  const status = {
    upload: "ready to upload",
    settled: "already accepted",
    rejected: "already rejected",
  };
  return `iOS build ${buildNumber}: ${status[action]}.\n`;
}

async function runReceipt({ env, run, receipt }) {
  const result = await recordReceipt({ ...run, ...receipt });
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    `${result.changed ? "Recorded" : "Already recorded"} ${receipt.receipt.kind} receipt for ${receipt.platform} build ${receipt.receipt.buildNumber}.\n`,
  );
}

async function runClaim({ env, run, dispatch, approval }) {
  if (approval.environment !== "ios-testflight") {
    throw new DispatchError(["An upload requires ios-testflight approval."]);
  }
  const claim = parseReceipt(
    { ...env, RECEIPT_PLATFORM: "ios", RECEIPT_KIND: "uploaded", RECEIPT_STORE_ID: "" },
    dispatch.platforms,
  );
  const result = await recordReceipt({ ...run, ...claim });
  if (!result.changed) {
    throw new DispatchError(["This iOS upload was already claimed. Reconcile before retrying."]);
  }
}

async function runReconcile({ env, run, history }) {
  const { decision } = await reconcileDelivery({ ...run, history });
  writeOutputs({
    action: decision.action,
    "build-number": String(decision.buildNumber ?? ""),
    kind: decision.kind ?? "",
  });
  appendFileSync(env.GITHUB_STEP_SUMMARY, reconcileSummary(decision));
  if (decision.kind === "rejected" || decision.action === "rejected") {
    throw new DispatchError([
      `App Store Connect rejected ios build ${decision.buildNumber}; re-run the workflow to allocate a new number.`,
    ]);
  }
}

async function runAllocate({ env, run, history, dispatch, candidate, approval, recordPath }) {
  if (history) await reconcileDelivery({ ...run, history });
  const storeBuildNumbers = history
    ? { ...dispatch.storeBuildNumbers, ios: storeBuildMark(history) }
    : dispatch.storeBuildNumbers;
  const { record, outcomes } = await allocateBuilds({
    store: run.store,
    candidate,
    runAttempt: run.runAttempt,
    storeBuildNumbers,
    approvedBy: approval.approvers,
  });
  writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  writeOutputs({ record: JSON.stringify(record) });
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    allocationSummary(record, outcomes, approval, run.runAttempt),
  );
}

const HANDLERS = {
  allocate: runAllocate,
  receipt: runReceipt,
  claim: runClaim,
  reconcile: runReconcile,
};

function parseCommand(env, command, recordPath) {
  if (!Object.hasOwn(HANDLERS, command) || (command === "allocate" && !recordPath)) {
    throw new DispatchError([
      "Usage: mobile-release-builds.mjs allocate <path> | receipt | claim | reconcile",
    ]);
  }
  const dispatch = parseDispatch(env);
  const workflowRun = parseWorkflowRun(env);
  const environment = env.MOBILE_RELEASE_ENVIRONMENT ?? "";
  if (!ENVIRONMENT_NAME.test(environment)) {
    throw new DispatchError(["MOBILE_RELEASE_ENVIRONMENT is not an environment name."]);
  }
  return {
    dispatch,
    workflowRun,
    environment,
    candidate:
      command === "allocate"
        ? parseCandidateRecord(env.CANDIDATE_RECORD, dispatch, workflowRun)
        : undefined,
    receipt: command === "receipt" ? parseReceipt(env, dispatch.platforms) : undefined,
    history: iosStoreHistory(env, dispatch, command),
  };
}

async function main([command, recordPath]) {
  const env = process.env;
  const parsed = parseCommand(env, command, recordPath);
  const { workflowRun } = parsed;
  if (!env.GH_TOKEN) throw new DispatchError(["GH_TOKEN is required to establish approval."]);
  const read = (path) =>
    JSON.parse(
      execFileSync("gh", ["api", path], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }),
    );
  const approval = await verifyApproval({
    read,
    repository: workflowRun.repository,
    runId: workflowRun.runId,
    environment: parsed.environment,
  });
  const store = gitStateStore({
    remote:
      env.MOBILE_RELEASE_STATE_REMOTE || `${env.GITHUB_SERVER_URL}/${workflowRun.repository}.git`,
    env: gitAuthEnv(env.GH_TOKEN),
  });
  const run = { store, runId: workflowRun.runId, runAttempt: workflowRun.runAttempt };
  try {
    await HANDLERS[command]({ ...parsed, env, run, approval, recordPath });
  } catch (error) {
    if (error instanceof GitError) throw new DispatchError([error.message]);
    throw error;
  } finally {
    store.close();
  }
}

await runAsEntry(import.meta.main, main);
