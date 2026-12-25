import { beforeEach, test } from "./support/test.ts";
import {
  expectRemovedAgentBackList,
  beforeRemovedAgentBackList,
  expectCopiedEditedAgent,
  beforeCopiedEditedAgent,
  expectDeletedOwnAgent,
  beforeDeletedOwnAgent,
} from "./support/studio-agent-removal-states.ts";

beforeEach(async ({ browser }) => {
  await browser.setViewport({ width: 1440, height: 1000 });
});

test("Back to list leaves a missing Agent for its list", async ({ app, screen, browser }) => {
  // Arrange
  const state = await beforeRemovedAgentBackList({ app, screen, browser }, "removedAgentBackList");

  // Act
  await screen.getByRole("button", "Back to list", { exact: true }).tap();

  // Assert
  await expectRemovedAgentBackList({ ...state });
});

test("a retained Agent exports edited JSON to the clipboard", async ({ app, screen, browser }) => {
  // Arrange
  const state = await beforeCopiedEditedAgent({ app, screen, browser }, "copiedEditedAgent");

  // Act
  await screen.getByRole("button", "Copy as JSON", { exact: true }).tap();

  // Assert
  await expectCopiedEditedAgent({ ...state });
});

test("an accepted Agent Delete discards its edits and navigates without another prompt", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const state = await beforeDeletedOwnAgent({ app, screen, browser }, "deletedOwnAgent");

  // Act
  await screen.getByRole("button", "Remove Agent", { exact: true }).tap();

  // Assert
  await expectDeletedOwnAgent({ ...state });
});
