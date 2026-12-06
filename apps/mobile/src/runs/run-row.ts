import type { RunNavigationEntry, RunPullRequest } from "@agent-easel/contracts";
import type { RunStateKind } from "../theme/tokens.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const isWorking = (block: RunNavigationEntry["blocks"][number]) =>
  block.state === "working" || block.state === "sent";

const leftAResult = (row: RunNavigationEntry) => row.result !== null && !row.result.outputMissing;

const latestPullRequest = (row: RunNavigationEntry): RunPullRequest | null =>
  row.repositories.findLast((worker) => worker.pullRequests.length > 0)?.pullRequests.at(-1) ??
  null;

export function runRowStatus(row: RunNavigationEntry): RunStateKind {
  if (row.attention.problem) return "problem";
  if (row.attention.needsInput) return "needs-input";
  if (row.lifecycle === "settled") return leftAResult(row) ? "finished" : "stopped";
  return row.blocks.some(isWorking) ? "working" : "waiting";
}

export function runRowContext(row: RunNavigationEntry): string | null {
  const reported = row.blocks.find((block) => block.workingMessage)?.workingMessage;
  if (reported) return reported;
  const askedBy = row.attention.matters.find((matter) => matter.blockName !== null)?.blockName;
  if (askedBy) return askedBy;
  if (row.lifecycle !== "settled") return null;
  const pullRequest = latestPullRequest(row);
  if (pullRequest?.state) return `PR #${pullRequest.number} ${pullRequest.state}`;
  return row.result?.endingName ?? row.endingName;
}

export function runRowAge(at: string, now: string): string {
  const ago = Date.parse(now) - Date.parse(at);
  if (ago < MINUTE_MS) return "just now";
  if (ago < HOUR_MS) return `${Math.floor(ago / MINUTE_MS)} min ago`;
  if (ago < DAY_MS) return `${Math.floor(ago / HOUR_MS)} h ago`;
  if (ago < 2 * DAY_MS) return "yesterday";
  return `${Math.floor(ago / DAY_MS)} d ago`;
}
