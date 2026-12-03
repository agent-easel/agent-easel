const RUN_REFERENCE = /^#?(easel-)?(\d{1,15})$/i;

export type RunReference = {
  readonly number: number;
  readonly form: "prefixed" | "bare";
  readonly digits: string;
};

/** Reads `EASEL-N`, `#EASEL-N`, `N` or the legacy `#N`; anything else is not a Run number. */
export function parseRunReference(value: string): RunReference | null {
  const match = RUN_REFERENCE.exec(value.trim());
  if (!match) return null;
  const digits = match[2] ?? "";
  return { number: Number(digits), form: match[1] ? "prefixed" : "bare", digits };
}

export function referenceOf(value: string): { id: string } | { number: number } {
  const parsed = parseRunReference(value);
  return parsed === null ? { id: value.trim() } : { number: parsed.number };
}

/** The one notation AgentEasel writes for a Run number. */
export const runNumberText = (number: number) => `EASEL-${number}`;
