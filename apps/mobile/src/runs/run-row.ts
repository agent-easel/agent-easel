import {
  runBlockWorking,
  type RunAttentionFlags,
  type RunLifecycle,
  type RunNavigationEntry,
  type RunPullRequest,
} from "@agent-easel/contracts";
import type { RunStateKind } from "../theme/tokens.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const latestPullRequest = (row: RunNavigationEntry): RunPullRequest | null =>
  row.repositories.findLast((worker) => worker.pullRequests.length > 0)?.pullRequests.at(-1) ??
  null;

export function runRowStatus(row: RunNavigationEntry): RunStateKind {
  return runStatus(
    row,
    row.attention,
    row.blocks.some((block) => runBlockWorking(block.state)),
  );
}

export function runStatus(
  row: {
    readonly lifecycle: RunLifecycle;
    readonly result: RunNavigationEntry["result"];
  },
  attention: RunAttentionFlags,
  working: boolean,
): RunStateKind {
  if (attention.problem) return "problem";
  if (attention.needsInput) return "needs-input";
  if (row.lifecycle !== "active")
    return row.result !== null && !row.result.outputMissing ? "finished" : "stopped";
  return working ? "working" : "waiting";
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
