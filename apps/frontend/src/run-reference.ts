export const RUN_NUMBER_PREFIX = "EASEL-";

export const runNumberText = (number: number) => `${RUN_NUMBER_PREFIX}${number}`;

export type RunReference = {
  readonly number: number;
  readonly form: "prefixed" | "bare";
  readonly digits: string;
};

const runReferencePattern = /^(#easel-|easel-|#)?(\d+)$/i;

export function parseRunReference(input: string): RunReference | null {
  const match = runReferencePattern.exec(input.trim());
  if (!match) return null;
  const [, prefix, digits = ""] = match;
  const number = Number(digits);
  if (!Number.isSafeInteger(number)) return null;
  return { number, form: prefix === undefined ? "bare" : "prefixed", digits };
}
