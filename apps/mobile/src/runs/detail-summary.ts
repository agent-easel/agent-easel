import {
  attentionPresentation,
  awaitsReviewInT3,
  runAttentionFlags,
  runBlockWorking,
  type RunAttention,
  type RunDetail,
} from "@agent-easel/contracts";
import { runStatus } from "./run-row.ts";
import { clockTime } from "./time-labels.ts";

function availableStatus(run: RunDetail, pending: readonly RunAttention[]) {
  if (run.statusSummary) return run.statusSummary;
  const reviews = run.blocks.filter(awaitsReviewInT3);
  return {
    ...runAttentionFlags(
      {
        lifecycle: run.lifecycle,
        settling: run.settlement !== null,
        workspaceFailed: run.workspace.mode === "worktree" && run.workspace.state === "failed",
        reviewInT3: reviews.length > 0,
      },
      pending,
    ),
    reviewLink: reviews.find((block) => block.link)?.link ?? null,
    working: run.blocks.some((block) => runBlockWorking(block.state)),
  };
}

function attentionLink(run: RunDetail, matter: RunAttention): string | null {
  if (matter.link) return matter.link;
  if (matter.bindingId)
    return run.threadBindings.find((binding) => binding.id === matter.bindingId)?.link ?? null;
  const block = run.blocks.find((block) => block.blockId === matter.blockId);
  if (block?.link) return block.link;
  const occurrence = run.humanOccurrences.find((item) => item.id === matter.occurrenceId);
  const origin = run.intents.find((item) => item.id === occurrence?.incomingIntentId)?.origin;
  return run.threadBindings.find((binding) => binding.threadId === origin?.threadId)?.link ?? null;
}

export function runDetailPresentation(run: RunDetail) {
  const pending = run.attention.filter((matter) => matter.settledAt === null);
  const summary = availableStatus(run, pending);
  const status = runStatus(run, summary, summary.working);
  if (!summary.needsInput) return { status, needsInputLink: null };
  const links = pending
    .filter((matter) => attentionPresentation(matter.kind) === "needs-input")
    .map((matter) => attentionLink(run, matter));
  return { status, needsInputLink: links.find(Boolean) ?? summary.reviewLink };
}

export function runDetailMeta(run: RunDetail, projectTitle: string | null): string {
  const at = run.lifecycle === "active" ? run.startedAt : (run.result?.acceptedAt ?? run.startedAt);
  const when = run.lifecycle === "active" ? `started ${clockTime(at)}` : `settled ${clockTime(at)}`;
  return [run.flowName, projectTitle, when].filter((part) => part !== null).join(" · ");
}
