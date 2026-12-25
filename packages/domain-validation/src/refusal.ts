import type { Result, ValidationIssue } from "@agent-easel/contracts";

type Refusal = Extract<Result<never>, { readonly ok: false }>;

export const invalidIssues = (
  issues: readonly ValidationIssue[],
  message = issues[0]!.message,
): Refusal => ({ ok: false, error: { code: "validation", message, issues } });

export const invalid = (code: string, path: string, message: string): Refusal =>
  invalidIssues([{ code, path, message }]);
