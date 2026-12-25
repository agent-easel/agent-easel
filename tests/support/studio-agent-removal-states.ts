import { chooseAgentAction, expectRetainedDefinition, openStudioAgent } from "./studio.ts";
import type { StudioFixtures } from "./studio.ts";
import { expect } from "e2e";
import { removeAgentElsewhere } from "./agents.ts";
/** Prerequisite stages replay one continuous editor-open history; tested operations stay in the test Acts. */
async function beforeRetainedCleanAgent(fixtures: StudioFixtures, prefix: string) {
  const { screen } = fixtures;
  const agent = await openStudioAgent(fixtures, `Removal · ${prefix} · Retained Agent`);
  await chooseAgentAction(screen, "Remove");
  await expect(
    screen.getByRole("dialog", `Remove “${agent.name}”?`, { exact: true }),
  ).toBeVisible();
  return { app: fixtures.app, screen: fixtures.screen, browser: fixtures.browser, prefix, agent };
}

async function expectRetainedCleanAgent(
  state: Awaited<ReturnType<typeof beforeRetainedCleanAgent>>,
) {
  const { app, screen, browser, agent } = state;
  await expect(screen.getByRole("dialog", `Remove “${agent.name}”?`, { exact: true })).toHaveCount(
    0,
  );
  await expect(browser).toHaveURL(`/studio/agents/${agent.id}`);
  // Save and More actions are disabled as a whole while the Agent no longer exists.
  await expectRetainedDefinition(screen, "Agent", ["Save", "More actions"]);
  await app.screenshot("agent-removed-retained");
  return { ...state };
}

async function beforeCleanAgentGuard(fixtures: StudioFixtures, prefix: string) {
  const previous = await beforeRetainedCleanAgent(fixtures, prefix);
  const { app, agent } = previous;
  await removeAgentElsewhere(app.baseUrl, agent.id);
  return expectRetainedCleanAgent({ ...previous });
}

async function expectCleanAgentGuard(state: Awaited<ReturnType<typeof beforeCleanAgentGuard>>) {
  const { app, screen, browser } = state;
  const guard = screen.getByRole(
    "dialog",
    "This Agent was removed elsewhere. Discard the retained draft?",
    { exact: true },
  );
  await expect(guard).toBeVisible();
  await browser.evaluate(
    "Promise.allSettled(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity).map((animation) => animation.finished)).then(() => null)",
  );
  await app.screenshot("agent-removed-discard-confirmation");
  return { ...state, guard };
}

async function beforeKeptCleanAgent(fixtures: StudioFixtures, prefix: string) {
  const previous = await beforeCleanAgentGuard(fixtures, prefix);
  const { screen } = previous;
  await screen.getByRole("button", "Back to Runs", { exact: true }).tap();
  return expectCleanAgentGuard({ ...previous });
}

async function expectKeptCleanAgent(state: Awaited<ReturnType<typeof beforeKeptCleanAgent>>) {
  const { screen, agent } = state;
  await expect(screen.getByLabel("Name", { exact: true })).toHaveValue(agent.name);
  return { ...state };
}

async function beforeDiscardedCleanAgent(fixtures: StudioFixtures, prefix: string) {
  const state = await (async () => {
    const previous = await beforeKeptCleanAgent(fixtures, prefix);
    const { guard } = previous;
    await guard.getByRole("button", "Keep editing", { exact: true }).tap();
    return expectKeptCleanAgent({ ...previous });
  })();
  const { screen } = state;
  await screen.getByRole("button", "Back to Runs", { exact: true }).tap();
  return { ...state };
}

async function expectDiscardedCleanAgent(
  state: Awaited<ReturnType<typeof beforeDiscardedCleanAgent>>,
) {
  const { screen } = state;
  await expect(screen.getByRole("button", "Back to Runs", { exact: true })).toHaveCount(0);
  return { ...state };
}

async function beforeMissingRemovedAgent(fixtures: StudioFixtures, prefix: string) {
  const previous = await beforeDiscardedCleanAgent(fixtures, prefix);
  const { guard } = previous;
  await guard.getByRole("button", "Discard", { exact: true }).tap();
  return expectDiscardedCleanAgent({ ...previous });
}

async function expectMissingRemovedAgent(
  state: Awaited<ReturnType<typeof beforeMissingRemovedAgent>>,
) {
  const { screen } = state;
  await expect(screen.getByText("Agent not found", { exact: true })).toBeVisible();
  return { ...state };
}

export async function beforeRemovedAgentBackList(fixtures: StudioFixtures, prefix: string) {
  const previous = await beforeMissingRemovedAgent(fixtures, prefix);
  const { app, agent } = previous;
  await app.open(`/studio/agents/${agent.id}`);
  return expectMissingRemovedAgent({ ...previous });
}

export async function expectRemovedAgentBackList(
  state: Awaited<ReturnType<typeof beforeRemovedAgentBackList>>,
) {
  const { browser, screen } = state;
  // Back to list returns to the list itself; only entering Agents selects the first Agent.
  await expect(browser).toHaveURL(/\/studio\/agents$/);
  await expect(screen.getByRole("heading", "Agents", { exact: true })).toBeVisible();
  await expect(screen.getByText("Agent not found", { exact: true })).toHaveCount(0);
  return { ...state };
}

export async function beforeCopiedEditedAgent(fixtures: StudioFixtures, prefix: string) {
  const { app, screen, browser } = fixtures;
  const agent = await openStudioAgent(fixtures, `Removal · ${prefix} · Clipboard Agent`);
  await removeAgentElsewhere(app.baseUrl, agent.id);
  await expect(screen.getByRole("button", "Copy as JSON", { exact: true })).toBeVisible();
  await screen.getByLabel("Prompt", { exact: true }).fill("Recover these unfinished edits.");
  await browser.evaluate(
    "void Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copiedAgentJson = text; } } })",
  );
  return { app: fixtures.app, screen: fixtures.screen, browser: fixtures.browser, prefix, agent };
}

export async function expectCopiedEditedAgent(
  state: Awaited<ReturnType<typeof beforeCopiedEditedAgent>>,
) {
  const { app, screen, browser, agent } = state;
  await expect(screen.getByText("Copied to clipboard.", { exact: true })).toBeVisible();
  const copied = await browser.evaluate("JSON.parse(window.copiedAgentJson)");
  expect(copied).toEqual({
    name: agent.name,
    prompt: "Recover these unfinished edits.",
    execution: agent.execution,
    exits: agent.exits,
    projectOverrides: agent.projectOverrides,
  });
  await app.screenshot("agent-removed-json-copied");
  return { ...state, copied };
}

export async function beforeDeletedOwnAgent(fixtures: StudioFixtures, prefix: string) {
  const { screen } = fixtures;
  const agent = await openStudioAgent(fixtures, `Removal · ${prefix} · Own Delete Agent`);
  await screen.getByLabel("Prompt", { exact: true }).fill("Unsaved edits to delete");
  await chooseAgentAction(screen, "Remove");
  return { app: fixtures.app, screen: fixtures.screen, browser: fixtures.browser, prefix, agent };
}

export async function expectDeletedOwnAgent(
  state: Awaited<ReturnType<typeof beforeDeletedOwnAgent>>,
) {
  const { screen, browser, agent } = state;
  await expect(browser).toHaveURL(/\/studio\/agents\/[^/]+$/);
  await expect(browser).not.toHaveURL(`/studio/agents/${agent.id}`);
  await expect(screen.getByRole("dialog", /Discard/)).toHaveCount(0);
  await expect(screen.getByRole("link", agent.name, { exact: false })).toHaveCount(0);
  return { ...state };
}
