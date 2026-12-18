import type { RunJoinMark, RunStep, RunStepState } from "@agent-easel/contracts";
import { currentStep, stepText, type StepLabelRun } from "./step-label.ts";
import { attentionOwnerId, endMarker, stepMarker, type StepMarker } from "./step-marker.ts";

const PREVIEW_CAP = 8;

interface StepPreviewEntry {
  readonly key: string;
  readonly marker: StepMarker;
  readonly owned: boolean;
  readonly name: string;
  readonly state: string;
}

interface StepPreview {
  readonly entries: readonly StepPreviewEntry[];
  readonly more: number;
}

const STATE_WORDS: Record<RunStepState, string> = {
  finished: "Finished",
  notReached: "Not reached",
  working: "Working",
  waiting: "Waiting",
  needsInput: "Needs input",
  problem: "Problem",
  stopped: "Stopped",
};

const ACTIVE = new Set<StepMarker>(["working", "waiting", "needsInput", "problem", "joinWaiting"]);

function entryName(item: RunStep | RunJoinMark) {
  if (item.state === "joinWaiting" || !item.inner) return item.name;
  return [item.name, ...item.inner.path].join(" › ");
}

function entryState(item: RunStep | RunJoinMark) {
  if (item.state === "joinWaiting") return `${item.arrived} of ${item.expected} arrived`;
  const visits = (item.inner ? item.inner.visits : item.visits) ?? 1;
  return [
    STATE_WORDS[item.state],
    visits > 1 ? `visit ${visits}` : null,
    item.queued ? `${item.queued} queued` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function endingEntry({ steps, result }: StepLabelRun): StepPreviewEntry | null {
  if (!steps.end) return null;
  const { state } = steps.end;
  const named =
    state === "reached" && result
      ? result.endingName
      : state === "settledManually"
        ? "Settled manually"
        : state === "noResult"
          ? "No result"
          : "Ending";
  return {
    key: "end",
    marker: endMarker(state),
    owned: false,
    name: named,
    state: state === "open" ? "Not reached" : "Ending",
  };
}

export function stepPreview(run: StepLabelRun): StepPreview {
  const ownerId = attentionOwnerId(run.steps);
  const entries = run.steps.items.map((item) => ({
    key: item.blockId,
    marker: stepMarker(item),
    owned: item.blockId === ownerId,
    name: entryName(item),
    state: entryState(item),
  }));
  const ordered = [
    ...entries.filter((entry) => ACTIVE.has(entry.marker)),
    ...entries.filter((entry) => !ACTIVE.has(entry.marker)),
  ];
  const ending = endingEntry(run);
  const room = PREVIEW_CAP - (ending ? 1 : 0);
  return {
    entries: [...ordered.slice(0, room), ...(ending ? [ending] : [])],
    more: Math.max(0, ordered.length - room),
  };
}

function leadText(run: StepLabelRun) {
  const ownerId = attentionOwnerId(run.steps);
  const owner = run.steps.items.find((item) => item.blockId === ownerId);
  if (owner && owner.state !== "joinWaiting")
    return `${STATE_WORDS[owner.state]}: ${stepText(owner)}`;
  const current = currentStep(run);
  if (!current) return null;
  const lead = `${STATE_WORDS[current.state]}: ${current.text}`;
  return current.arrivals ? `${lead}, ${current.arrivals}` : lead;
}

function countsText({ steps }: StepLabelRun) {
  const counted = steps.items.filter((item): item is RunStep => item.state !== "joinWaiting");
  const count = (state: RunStepState) => counted.filter((step) => step.state === state).length;
  const finished = count("finished");
  const needsInput = count("needsInput");
  const problems = count("problem");
  const stopped = count("stopped");
  return [
    finished && `${finished} finished`,
    needsInput && `${needsInput} needs input`,
    problems && `${problems} ${problems === 1 ? "problem" : "problems"}`,
    stopped && `${stopped} stopped`,
  ]
    .filter(Boolean)
    .join(", ");
}

export function stepSummary(run: StepLabelRun): string | null {
  const lead = run.lifecycle === "settled" ? null : leadText(run);
  const counts = countsText(run);
  const parts = [lead, counts || null].filter(Boolean);
  return parts.length ? parts.join(". ") : null;
}
