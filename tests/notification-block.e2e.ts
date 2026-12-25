import { expect } from "e2e";
import { test } from "./support/test.ts";
import { readFlow, saveFlowElsewhere, saveSingleAgentFlow } from "./support/flows.ts";
import { readHistoryRun } from "./support/run-history.ts";
import {
  expectFlowSaved,
  readinessSummary,
  savedReadinessIssues,
  saveFlowWithReadiness,
  type StudioFixtures,
} from "./support/studio.ts";

const message = "The spec is ready for your decision.";

async function saveDecisionFlow(baseUrl: string | undefined) {
  const flowId = await saveSingleAgentFlow(
    baseUrl,
    "Notify before the decision",
    "Runtime worker",
    {
      id: "worker",
      name: "Coder",
      x: 320,
      y: 200,
    },
  );
  const flow = await readFlow(baseUrl, flowId);
  await saveFlowElsewhere(baseUrl, flow, {
    graph: {
      ...flow.graph,
      blocks: [
        ...flow.graph.blocks,
        { id: "decision", kind: "human", name: "Your decision", position: { x: 1160, y: 200 } },
      ],
    },
  });
  return flowId;
}

async function unsavedNotification({ app, screen, browser }: StudioFixtures) {
  await browser.setViewport({ width: 1920, height: 1000 });
  const flowId = await saveDecisionFlow(app.baseUrl);
  await app.open(`/studio/flows/${flowId}`);
  await screen.getByRole("button", "Add Notification").tap();
  await screen.getByLabel("Name", { exact: true }).fill("Spec ready");
  await screen.getByRole("button", "Close block settings").tap();
  await screen.getByRole("button", "Fit Flow", { exact: true }).tap();
  const notification = screen.getByRole("article", "Block Spec ready");
  await screen.getByRole("button", "Connect exit Done of Coder").dragTo(notification);
  await screen.getByRole("button", "Notification Spec ready").tap();
  await screen.getByRole("button", /^Targets of output/).tap();
  await screen.getByRole("menuitemcheckbox", "Your decision").tap();
  await browser.keyboard.press("Escape");
  return { flowId, notification };
}

async function savedNotification(fixtures: StudioFixtures) {
  const unsaved = await unsavedNotification(fixtures);
  await fixtures.screen.getByLabel("Message", { exact: true }).fill(message);
  await saveFlowWithReadiness(fixtures.screen, "Ready");
  return unsaved;
}

test("a Notification saved without a message is a readiness gap the issues name", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { notification } = await unsavedNotification({ app, screen, browser });

  // Act
  const issues = await savedReadinessIssues(screen, /^Not ready\s*1 issue$/);

  // Assert
  await expect(issues).toContainText("Write the message Spec ready shows.");
  await expect(notification).toContainText("no message");
  await app.screenshot("notification-readiness-missing-message");
});

test("a Notification given a message saves ready and keeps it after a reload", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { notification } = await unsavedNotification({ app, screen, browser });
  await screen.getByLabel("Message", { exact: true }).fill(message);

  // Act
  await screen.getByRole("button", "Save", { exact: true }).tap();

  // Assert
  await expectFlowSaved(screen);
  await expect(readinessSummary(screen, "Ready")).toBeVisible();
  await browser.reload();
  await expect(notification).toContainText(message);
  await screen.getByRole("button", "Notification Spec ready").tap();
  await expect(screen.getByLabel("Message", { exact: true })).toHaveValue(message);
  await app.screenshot("notification-authored-ready");
});

test("a Run that reaches a Notification shows when it was sent and hands the worker's result on", async ({
  app,
  screen,
  browser,
  fixture,
}) => {
  // Arrange
  const { flowId, notification } = await savedNotification({ app, screen, browser });
  const { id: runId } = await fixture.scenarios.ensure({
    key: "notification-decision",
    flow: { id: flowId },
  });
  await app.open(`/runs/${runId}`);
  await expect(notification).toContainText("Not visited");

  // Act
  await fixture.scenarios.transition({
    id: runId,
    state: "result reported",
    message: "The spec covers **search**.",
  });

  // Assert
  await expect(notification).toContainText(/Sent · \d\d:\d\d/);
  await expect(
    screen
      .getByRole("complementary", "Run inspector")
      .getByRole("article", "Needs input · Your decision", { exact: true }),
  ).toContainText("The spec covers search.");
  await screen.getByRole("button", /^Notification Spec ready, Finished/).tap();
  await expect(screen.getByRole("region", "Message")).toContainText(message);
  await screen.getByRole("button", "Show timeline", { exact: true }).tap();
  await expect(screen.getByRole("region", "Timeline")).toContainText("notification sent");
  await app.screenshot("notification-run-sent");
  const run = await readHistoryRun(app.baseUrl, runId);
  expect(run.events.filter((event) => event.kind === "notification-sent")).toHaveLength(1);
});
