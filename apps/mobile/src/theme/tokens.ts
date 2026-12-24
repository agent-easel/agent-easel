export const Color = {
  background: 0x09090bff,
  foreground: 0xfafafaff,
  card: 0x18181bff,
  accent: 0x1c1c1fff,
  border: 0x27272aff,
  mutedForeground: 0xa1a1aaff,
  subtleForeground: 0x71717aff,
  primary: 0x6366f1ff,
  primaryForeground: 0xffffffff,
  secondaryFill: 0xffffff14,
  secondaryOutline: 0xffffff29,
  destructive: 0xef4444ff,
  success: 0x22c55eff,
  attention: 0xf59e0bff,
  attentionTint: 0xf59e0b1f,
  attentionOutline: 0xf59e0b66,
  statusWorking: 0x22d3eeff,
  statusWaiting: 0x818cf8ff,
} as const;

export const STALE_OPACITY = 0.6;

export const Spacing = {
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
} as const;

export const Radius = {
  sm: 4,
  md: 7,
  lg: 8,
  xl: 12,
  card: 16,
  pill: 999,
} as const;

export const RUN_STATES = [
  "working",
  "waiting",
  "needs-input",
  "problem",
  "finished",
  "stopped",
] as const;

export type RunStateKind = (typeof RUN_STATES)[number];

const runStates: Record<RunStateKind, { label: string; color: number }> = {
  working: { label: "Working", color: Color.statusWorking },
  waiting: { label: "Waiting", color: Color.statusWaiting },
  "needs-input": { label: "Needs input", color: Color.attention },
  problem: { label: "Problem", color: Color.destructive },
  finished: { label: "Finished", color: Color.success },
  stopped: { label: "Stopped", color: Color.mutedForeground },
};

const TINT_ALPHA = Math.round(0.16 * 255);

export function runState(kind: RunStateKind) {
  const { label, color } = runStates[kind];
  return { label, color, tint: (color - (color % 0x100) + TINT_ALPHA) >>> 0 };
}
