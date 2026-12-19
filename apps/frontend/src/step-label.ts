import type { RunNavigationEntry, RunStep } from "@agent-easel/contracts";
import { shownSteps } from "./step-marker.ts";

export type StepLabelRun = Pick<RunNavigationEntry, "lifecycle" | "settledReason" | "steps"> & {
  readonly result: Pick<NonNullable<RunNavigationEntry["result"]>, "endingName"> | null;
};

export interface StepLabel {
  readonly text: string;
  readonly tone: "default" | "attention" | "error" | "success";
}

const plain = (text: string): StepLabel => ({ text, tone: "default" });

export function stepText(step: RunStep) {
  const name = step.inner?.path.at(-1) ?? step.name;
  const visits = (step.inner ? step.inner.visits : step.visits) ?? 1;
  return visits > 1 ? `${name} ${visits}` : name;
}

function settledLabel({ lifecycle, settledReason, steps, result }: StepLabelRun): StepLabel | null {
  if (lifecycle !== "settled") return null;
  const end = steps.end?.state ?? (settledReason === "manual" ? "settledManually" : "noResult");
  if (end === "settledManually") return plain("Settled manually");
  if (end === "noResult") return plain("No result");
  return end === "reached" && result ? { text: result.endingName, tone: "success" } : null;
}

interface CurrentStep {
  readonly state: "working" | "waiting";
  readonly text: string;
  readonly arrivals?: string;
}

export function currentStep({ steps }: Pick<StepLabelRun, "steps">): CurrentStep | null {
  const stepsOnly = steps.items.filter((item): item is RunStep => item.state !== "joinWaiting");
  for (const state of ["working", "waiting"] as const) {
    const current = stepsOnly.filter((step) => step.state === state);
    const [first, ...others] = current;
    if (first)
      return {
        state,
        text: others.length ? `${stepText(first)} +${others.length}` : stepText(first),
      };
  }
  const join = steps.items.find((item) => item.state === "joinWaiting");
  return join?.state === "joinWaiting"
    ? { state: "waiting", text: join.name, arrivals: `${join.arrived} of ${join.expected} arrived` }
    : null;
}

function currentLabel(run: StepLabelRun): StepLabel | null {
  const current = currentStep(run);
  return current
    ? plain(current.arrivals ? `${current.text} · ${current.arrivals}` : current.text)
    : null;
}

export function stepLabel(run: StepLabelRun): StepLabel | null {
  const settled = settledLabel(run);
  if (settled) return settled;
  const { owner } = shownSteps(run.steps);
  if (owner)
    return { text: stepText(owner), tone: owner.state === "problem" ? "error" : "attention" };
  return currentLabel(run);
}
