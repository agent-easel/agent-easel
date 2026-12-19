import { expect, it } from "@effect/vitest";
import { AGENTEASEL_RUN_REVIEW_SKILL } from "../src/agenteasel-run-review-skill.ts";

it("earlier-Run comparison lists by Project and Flow, not Problem diagnostics", () => {
  // Arrange
  const skill = AGENTEASEL_RUN_REVIEW_SKILL;

  // Act
  const hasComparisonGuidance = skill.includes("do not search failure-theme words");
  const hasDiagnosticLimit = skill.includes("not Problem diagnostics");
  const stillMentionsFailureTheme = /Compare earlier Runs[\s\S]*failure theme/.test(skill);
  const includesArchived = skill.includes("Include `lifecycle` with `archived`");

  // Assert
  expect(hasComparisonGuidance).toBe(true);
  expect(hasDiagnosticLimit).toBe(true);
  expect(stillMentionsFailureTheme).toBe(false);
  expect(includesArchived).toBe(true);
});

it("repository fixes use the target repository's documented verification commands", () => {
  // Arrange
  const skill = AGENTEASEL_RUN_REVIEW_SKILL;

  // Act
  const documentsTargetRepo = skill.includes("target repository's documented verification");
  const marksMissingEvidence = skill.includes("**missing evidence**");
  const prescribesAgentEaselCheck = skill.includes("pnpm check:static");

  // Assert
  expect(documentsTargetRepo).toBe(true);
  expect(marksMissingEvidence).toBe(true);
  expect(prescribesAgentEaselCheck).toBe(false);
});
