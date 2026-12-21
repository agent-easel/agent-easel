export const RUN_TEXT_CAPS = {
  input: 2_000,
  blockResult: 1_500,
  runOutput: 3_000,
} as const;

export type CappedText = { text: string; truncated: boolean; length: number };

export function capped(text: string, cap: number): CappedText {
  const characters = Array.from(text);
  return characters.length > cap
    ? {
        text: characters.slice(0, cap).join(""),
        truncated: true,
        length: characters.length,
      }
    : { text, truncated: false, length: characters.length };
}

export const cappedOrNull = (text: string | null, cap: number) =>
  text === null ? null : capped(text, cap);
