import { expect, it } from "@effect/vitest";
import type { ConditionCheck } from "@agent-easel/contracts";
import { selectedConditionRule } from "@agent-easel/domain-validation";
import { checkedRule } from "./support/scenarios.ts";

const arrival = {
  number: 2,
  message: "",
  flowInput: "",
  sourceBlockId: "review",
  exitId: "fail",
};
const containsAny = (...phrases: string[]): ConditionCheck => ({
  kind: "message",
  operator: "contains-any",
  phrases,
});

it.for([
  ["a phrase inside a sentence", "Found 2 errors in the build.", "error", "rule"],
  ["another case", "LGTM, merge it", "lgtm", "rule"],
  ["a phrase of several words", "The change is not approved yet", "not approved", "rule"],
  ["the middle of a word", "The build is green", "ui", undefined],
  ["a file extension", "src/button.tsx", ".tsx", "rule"],
  ["a decomposed accent", "Gotowe: zażo\u0301łć", "zażółć", "rule"],
  ["the inside of a word after an accent", "zażółć", "łć", undefined],
  ["a script without spaces", "修正版をレビュー", "レビュー", "rule"],
  ["a later match after one inside a word", "build the ui", "ui", "rule"],
  ["pattern characters as text", "cost (a+b)", "(a+b)", "rule"],
  ["pattern characters that would match", "aab", "a+b", undefined],
] as const)("looking for %s", ([, message, phrase, expected]) => {
  // Arrange
  const rule = checkedRule("rule", "Rule", [containsAny(phrase)]);

  // Act
  const selected = selectedConditionRule([rule], { ...arrival, message });

  // Assert
  expect(selected?.id).toBe(expected);
});

it.for([
  ["contains-none", { operator: "contains-none", phrases: ["bug"] }, "All good", "rule"],
  ["contains-none", { operator: "contains-none", phrases: ["ok", "bug"] }, "A bug", undefined],
  ["empty", { operator: "empty" }, " \n", "rule"],
  ["empty", { operator: "empty" }, "Done", undefined],
  ["not-empty", { operator: "not-empty" }, "Done", "rule"],
] as const)("a message check with %s", ([, check, message, expected]) => {
  // Arrange
  const rule = checkedRule("rule", "Rule", [{ kind: "message", ...check }]);

  // Act
  const selected = selectedConditionRule([rule], { ...arrival, message });

  // Assert
  expect(selected?.id).toBe(expected);
});

it.for([
  ["the block by any exit", "is", "review", null, "rule"],
  ["the block by that exit", "is", "review", "fail", "rule"],
  ["the block by another exit", "is", "review", "pass", undefined],
  ["a block other than another one", "is-not", "coder", null, "rule"],
  ["a block other than itself", "is-not", "review", null, undefined],
] as const)("a source check for %s", ([, operator, blockId, exitId, expected]) => {
  // Arrange
  const rule = checkedRule("rule", "Rule", [{ kind: "source", operator, blockId, exitId }]);

  // Act
  const selected = selectedConditionRule([rule], arrival);

  // Assert
  expect(selected?.id).toBe(expected);
});

it("the first rule whose checks match wins: every check with all, one of them with any", () => {
  // Arrange
  const late: ConditionCheck = { kind: "arrival", operator: "at-least", number: 5 };
  const early: ConditionCheck = { kind: "arrival", operator: "at-most", number: 2 };
  const all = checkedRule("all", "All", [late, containsAny("bug")]);
  const any = checkedRule("any", "Any", [late, containsAny("bug")], "any");
  const next = checkedRule("next", "Next", [early]);

  // Act
  const selected = selectedConditionRule([all, any, next], { ...arrival, message: "A bug" });

  // Assert
  expect(selected).toBe(any);
});
