export const DETAIL_READY = "phone-detail-host ready ";
export const SWITCH_PROJECT_NAME = "Orion repository";
export const SWITCH_FLOW_NAME = "Orion delivery";

export interface DetailRunSeed {
  readonly key: string;
  readonly title: string;
  readonly prompt: string;
}

export const DETAIL_RUNS: Readonly<Record<string, DetailRunSeed>> = {
  review: {
    key: "review",
    title: "Add the Run detail",
    prompt: "Show Progress, Result and Input for one Run on the phone.",
  },
  secondPass: {
    key: "secondPass",
    title: "Polish the empty state",
    prompt: "Take a second pass over the empty-state copy.",
  },
  shipped: {
    key: "shipped",
    title: "Fix the copy button",
    prompt: "Copy the Run result to the phone's clipboard.",
  },
  quiet: {
    key: "quiet",
    title: "Drop the stale banner",
    prompt: "Take the stale banner out of the Run header.",
  },
  pendingQuestion: {
    key: "pendingQuestion",
    title: "Check diagnostic permissions",
    prompt: "Check permission to export the diagnostic log.",
  },
};
