import { parseRunReference } from "@agent-easel/contracts";

export function referenceOf(value: string): { id: string } | { number: number } {
  const parsed = parseRunReference(value);
  return parsed === null ? { id: value.trim() } : { number: parsed.number };
}
