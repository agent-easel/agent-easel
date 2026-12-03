type RunReference = {
  readonly number: number;
  readonly form: "prefixed" | "bare";
  readonly digits: string;
};

const runReferencePattern = /^(?:#?easel-|#)?(\d+)$/i;

export function parseRunReference(input: string): RunReference | null {
  const text = input.trim();
  const digits = runReferencePattern.exec(text)?.[1];
  if (digits === undefined) return null;

  const number = Number(digits);
  if (!Number.isSafeInteger(number)) return null;
  return { number, form: text === digits ? "bare" : "prefixed", digits };
}

export function referenceOf(value: string): { id: string } | { number: number } {
  const parsed = parseRunReference(value);
  return parsed === null ? { id: value.trim() } : { number: parsed.number };
}
