import { beforeEach, test } from "./support/test.ts";
import {
  expectRemovedFlowBackList,
  beforeRemovedFlowBackList,
  expectUpdatedFlowJson,
  beforeUpdatedFlowJson,
} from "./support/studio-flow-removal-states.ts";

beforeEach(async ({ browser }) => {
  await browser.setViewport({ width: 1920, height: 1000 });
});
test("Back to list leaves a missing Flow for its list", async ({ app, screen, browser }) => {
  // Arrange
  const state = await beforeRemovedFlowBackList({ app, screen, browser }, "removedFlowBackList");

  // Act
  await screen.getByRole("button", "Back to list", { exact: true }).tap();

  // Assert
  await expectRemovedFlowBackList({ ...state });
});

test("editing a retained Flow updates its open recovery JSON", async ({ app, screen, browser }) => {
  // Arrange
  const state = await beforeUpdatedFlowJson({ app, screen, browser }, "updatedFlowJson");

  // Act
  await screen.getByLabel("Flow name", { exact: true }).fill("Recovered unfinished Flow");

  // Assert
  await expectUpdatedFlowJson({ ...state });
});
