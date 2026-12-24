import { beforeEach, test } from "./support/test.ts";
import { expect } from "e2e";
import {
  elapse,
  hostT3Observations,
  openApproved,
  openRemoteBrowser,
  openWaitingConnection,
} from "./support/remote-access.ts";

beforeEach(async ({ app }) => {
  await openRemoteBrowser(app);
});

test("opening authorization from a remote browser starts approval in the host's browser", async ({
  fixture,
  app,
  screen,
}) => {
  // Arrange
  await fixture.remoteAccess.t3Endpoint();
  await openApproved(app, "/settings/connection");
  await expect(screen.getByText("Authorize AgentEasel in T3 Code").first()).toBeVisible();
  await expect(screen.getByRole("button", "Authorize", { exact: true })).toBeVisible();
  await expect(screen.getByRole("button", "Edit address", { exact: true })).toBeEnabled();
  await app.screenshot("remote-connection-needs-authorization");

  // Act
  await screen.getByRole("button", "Authorize", { exact: true }).tap();

  // Assert
  await expect(
    screen.getByText("Approve in the browser on the AgentEasel host").first(),
  ).toBeVisible();
  await expect(screen.getByText("Waiting for approval", { exact: true })).toBeVisible();
  expect((await hostT3Observations(app)).authorizationStarts).toBe(1);
  await app.screenshot("remote-connection-waiting");
});

test("the waiting connection screen turns Connected from the live connection, without status reads", async ({
  fixture,
  app,
  screen,
}) => {
  // Arrange: longer than two former 2.5 s polling periods passes without any status read.
  await openWaitingConnection(app, screen);
  await fixture.remoteAccess.resetConnectionReads();
  await elapse(6_000);

  // Act: the owner approves in T3 on the host; nobody touches this screen.
  await fixture.remoteAccess.t3Approve();

  // Assert
  await expect(screen.getByText("Connected", { exact: true }).first()).toBeVisible({
    timeout: 8_000,
  });
  await expect(
    screen.getByText("Approve in the browser on the AgentEasel host").first(),
  ).toHaveCount(0);
  await expect(screen.getByRole("button", "Authorize", { exact: true })).toHaveCount(0);
  await expect(screen.getByRole("button", "Reauthorize", { exact: true })).toBeVisible();
  expect((await hostT3Observations(app)).connectionReads).toBe(0);
  await app.screenshot("remote-connection-connected");
});

test("a remote browser changes the T3 Code address the host uses", async ({ app, screen }) => {
  // Arrange
  await openApproved(app, "/settings/connection");
  await screen.getByRole("button", "Edit address", { exact: true }).tap();
  await expect(screen.getByText(/T3 Code must run on the AgentEasel host/)).toBeVisible();
  await screen.getByLabel("Address", { exact: true }).fill("http://127.0.0.1:4773/mcp");
  await app.screenshot("remote-connection-edit-address");

  // Act
  await screen.getByRole("button", "Save", { exact: true }).tap();

  // Assert
  await expect(screen.getByText("http://127.0.0.1:4773/mcp", { exact: true })).toBeVisible();
  const saved = await fetch(new URL("/api/connection", app.baseUrl));
  expect(await saved.json()).toMatchObject({
    ok: true,
    value: { endpoint: "http://127.0.0.1:4773/mcp" },
  });
});
