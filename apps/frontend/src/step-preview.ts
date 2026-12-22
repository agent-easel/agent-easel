import type {
  RunJoinMark,
  RunNavigationEntry,
  RunStep,
  RunStepState,
} from "@agent-easel/contracts";
import type { RunActivity } from "./run-status.ts";
import { currentStep, stepText, type StepLabelRun } from "./step-label.ts";
import { endMarker, shownSteps, stepMarker, type StepMarker } from "./step-marker.ts";

const PREVIEW_CAP = 8;

interface StepPreviewEntry {
  readonly key: string;
  readonly marker: StepMarker;
  readonly owned: boolean;
  readonly name: string;
  readonly state: string;
  readonly showsWord: boolean;
}

interface StepPreview {
  readonly entries: readonly StepPreviewEntry[];
  readonly more: number;
  readonly notReached: string | null;
}

export type NamedState = Extract<RunStepState, "needsInput" | "problem" | "working" | "waiting">;

interface PreviewStatus {
  readonly showActivity: boolean;
  readonly named: readonly NamedState[];
}

export function previewStatus(
  activity: RunActivity,
  attention: Pick<RunNavigationEntry["attention"], "needsInput" | "problem">,
): PreviewStatus {
  const badges = (["needsInput", "problem"] as const).filter((state) => attention[state]);
  const moving = activity === "working" || activity === "waiting";
  if (badges.length) return { showActivity: !moving && activity !== "idle", named: badges };
  return { showActivity: true, named: moving ? [activity] : [] };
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

function entryState(item: RunStep | RunJoinMark, showsWord: boolean) {
  if (item.state === "joinWaiting") return `${item.arrived} of ${item.expected} arrived`;
  const visits = (item.inner ? item.inner.visits : item.visits) ?? 1;
  return [
    showsWord ? STATE_WORDS[item.state] : null,
    visits > 1 ? `visit ${visits}` : null,
    item.queued ? `${item.queued} queued` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function endingEntry({ steps, result }: StepLabelRun): StepPreviewEntry | null {
  if (!steps.end || steps.end.state === "open") return null;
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
    state: "Ending",
    showsWord: true,
  };
}

function notReachedText({ steps }: StepLabelRun) {
  const { items } = shownSteps(steps);
  const count =
    items.filter((item) => item.state === "notReached").length +
    Number(steps.end?.state === "open");
  return count ? `${count} ${count === 1 ? "step" : "steps"} not reached` : null;
}

export function stepPreview(
  run: StepLabelRun,
  statusNames: readonly NamedState[] = [],
): StepPreview {
  const { items, owner } = shownSteps(run.steps);
  const entries = items
    .filter((item) => item.state !== "notReached")
    .map((item) => {
      const showsWord = !statusNames.some((state) => state === item.state);
      return {
        key: item.blockId,
        marker: stepMarker(item),
        owned: item === owner,
        name: entryName(item),
        state: entryState(item, showsWord),
        showsWord,
      };
    });
  const ordered = [
    ...entries.filter((entry) => ACTIVE.has(entry.marker)),
    ...entries.filter((entry) => !ACTIVE.has(entry.marker)),
  ];
  const ending = endingEntry(run);
  const room = PREVIEW_CAP - (ending ? 1 : 0);
  return {
    entries: [...ordered.slice(0, room), ...(ending ? [ending] : [])],
    more: Math.max(0, ordered.length - room),
    notReached: notReachedText(run),
  };
}

function leadText(run: StepLabelRun) {
  const { owner } = shownSteps(run.steps);
  if (owner) return `${STATE_WORDS[owner.state]}: ${stepText(owner)}`;
  const current = currentStep(run);
  if (!current) return null;
  const lead = `${STATE_WORDS[current.state]}: ${current.text}`;
  return current.arrivals ? `${lead}, ${current.arrivals}` : lead;
}

function countsText({ steps }: StepLabelRun) {
  const counted = shownSteps(steps).items.filter(
    (item): item is RunStep => item.state !== "joinWaiting",
  );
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
