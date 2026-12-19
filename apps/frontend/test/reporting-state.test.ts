import { expect, it } from "vite-plus/test";
import type { ReportingInstallation } from "@agent-easel/contracts";
import { optionalSkillRows } from "../src/reporting-state.tsx";

function harness(
  id: string,
  optionalSkills: ReportingInstallation["optionalSkills"],
): ReportingInstallation {
  return {
    id,
    provider: "codex",
    kind: "instance",
    instances: [`${id}-main`],
    path: `/home/${id}/.codex/config.toml`,
    skillsPath: `/home/${id}/.codex/skills`,
    status: "installed",
    message: "",
    launchSkill: "current",
    optionalSkills,
    runtimeEvidence: "UNVERIFIED",
    actions: { install: false, repair: false, reinstall: true },
  };
}

const harnessName = (target: ReportingInstallation) => (target.id === "codex" ? "Codex" : "Claude");

it("agenteasel-run-review omits the status badge when every harness only reports missing", () => {
  // Arrange
  const targets = [
    harness("codex", [
      { name: "factory-start-run", state: "current" },
      { name: "setup-factory", state: "current" },
      { name: "factory-configure", state: "current" },
      { name: "agenteasel-runs", state: "current" },
      { name: "agenteasel-run-review", state: "missing" },
    ]),
  ];

  // Act
  const runReview = optionalSkillRows(targets, harnessName).find(
    (row) => row.name === "agenteasel-run-review",
  );

  // Assert
  expect(runReview).toMatchObject({
    showBadge: false,
    scope: "Codex (missing)",
  });
});

it("agenteasel-run-review still shows Outdated when a harness copy is outdated", () => {
  // Arrange
  const targets = [
    harness("codex", [{ name: "agenteasel-run-review", state: "current" }]),
    harness("claude", [{ name: "agenteasel-run-review", state: "outdated" }]),
  ];

  // Act
  const runReview = optionalSkillRows(targets, harnessName).find(
    (row) => row.name === "agenteasel-run-review",
  );

  // Assert
  expect(runReview).toMatchObject({ showBadge: true, status: "Outdated" });
});

it("agenteasel-run-review omits the badge when missing even if another harness is unavailable", () => {
  // Arrange
  const targets = [
    harness("codex", [{ name: "agenteasel-run-review", state: "missing" }]),
    harness("claude", []),
  ];

  // Act
  const runReview = optionalSkillRows(targets, harnessName).find(
    (row) => row.name === "agenteasel-run-review",
  );

  // Assert
  expect(runReview).toMatchObject({
    showBadge: false,
    scope: "Codex (missing), Claude (unavailable)",
  });
});

it("other optional skills still show Outdated when missing", () => {
  // Arrange
  const targets = [
    harness("codex", [
      { name: "agenteasel-runs", state: "missing" },
      { name: "agenteasel-run-review", state: "current" },
    ]),
  ];

  // Act
  const runs = optionalSkillRows(targets, harnessName).find(
    (row) => row.name === "agenteasel-runs",
  );

  // Assert
  expect(runs).toMatchObject({
    showBadge: true,
    status: "Outdated",
  });
});
