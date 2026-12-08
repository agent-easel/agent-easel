import type { RunStateKind } from "../theme/tokens.ts";
import { dayAndTime } from "./time-labels.ts";

const visitStates = {
  queued: "waiting",
  active: "working",
  stopping: "working",
  returned: "finished",
  "nothing-returned": "stopped",
  cancelled: "stopped",
} as const satisfies Record<string, RunStateKind>;

export function subflowVisitStatus(state: keyof typeof visitStates): RunStateKind {
  return visitStates[state];
}

export function subflowVisitMeta(
  number: number,
  arrivedAt: string,
  completedAt: string | null,
): string {
  const ended = completedAt === null ? null : `ended ${dayAndTime(completedAt)}`;
  return [`Visit ${String(number)}`, `arrived ${dayAndTime(arrivedAt)}`, ended]
    .filter((part) => part !== null)
    .join(" · ");
}
