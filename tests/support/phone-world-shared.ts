export const WORLD_READY = "phone-world-host ready ";

export interface PhoneRunSeed {
  readonly key: string;
  readonly title: string;
  readonly prompt: string;
  readonly state: "working" | "asking" | "settled" | "stopped";
}

export const PHONE_RUNS: readonly PhoneRunSeed[] = [
  {
    key: "search-filters",
    title: "Search result filters",
    prompt: "Keep the archived search results out of the default filter.",
    state: "stopped",
  },
  {
    key: "diagnostic-log",
    title: "Diagnostic log export",
    prompt: "Add a diagnostic log export to Settings and keep redaction.",
    state: "working",
  },
  {
    key: "empty-state",
    title: "Agent asked about empty-state wording",
    prompt: "Talk through the empty-state wording before changing it.",
    state: "asking",
  },
  {
    key: "onboarding-copy",
    title: "Clearer onboarding copy",
    prompt: "Polish the first-run welcome copy for Atlas.",
    state: "settled",
  },
];

export function phoneRunSeed(projectId: string, flowId: string, seed: PhoneRunSeed) {
  return {
    requestId: `phone-${seed.key}`,
    projectId,
    flowId,
    input: seed.prompt,
    title: seed.title,
    titleProvenance: "automatic" as const,
    createdAt: new Date().toISOString(),
  };
}
