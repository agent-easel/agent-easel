import type { ConditionCheck, ConditionRule } from "@agent-easel/contracts";

export const checkedRule = (
  id: string,
  name: string,
  checks: readonly ConditionCheck[],
  match: ConditionRule["match"] = "all",
): ConditionRule => ({ id, name, match, checks });

export const arrivalRule = (id: string, name: string, number: number | null) =>
  checkedRule(id, name, [{ kind: "arrival", operator: "at-least", number }]);
