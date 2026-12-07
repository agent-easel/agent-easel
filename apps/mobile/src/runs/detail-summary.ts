import { attentionPresentation, type RunDetail } from "@agent-easel/contracts";
import type { RunStateKind } from "../theme/tokens.ts";
import { clockTime } from "./time-labels.ts";

const isWorking = (block: RunDetail["blocks"][number]) =>
  block.state === "working" || block.state === "sent";

const presented = (run: RunDetail) =>
  new Set(run.attention.map((matter) => attentionPresentation(matter.kind)));

export function runDetailStatus(run: RunDetail): RunStateKind {
  const kinds = presented(run);
  if (kinds.has("problem")) return "problem";
  if (kinds.has("needs-input")) return "needs-input";
  if (run.lifecycle !== "active")
    return run.result !== null && !run.result.outputMissing ? "finished" : "stopped";
  return run.blocks.some(isWorking) ? "working" : "waiting";
}

export function runDetailMeta(run: RunDetail, projectTitle: string | null): string {
  const at = run.lifecycle === "active" ? run.startedAt : (run.result?.acceptedAt ?? run.startedAt);
  const when = run.lifecycle === "active" ? `started ${clockTime(at)}` : `settled ${clockTime(at)}`;
  return [run.flowName, projectTitle, when].filter((part) => part !== null).join(" · ");
}
