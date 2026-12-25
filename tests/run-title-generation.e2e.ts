import assert from "node:assert/strict";
import { beforeEach, test } from "./support/test.ts";
import { expect, type App, type Screen } from "e2e";
import type {
  Result,
  RunTitleSetting,
  UpdateRunTitleSettingInput,
} from "../packages/contracts/src/index.ts";
import { openComposerWithFlow } from "./support/composer.ts";
import { archiveJourneyRun, findRun, readHistoryRun } from "./support/run-history.ts";
import { openApproved, openRemoteBrowser } from "./support/remote-access.ts";
import { applyRunState } from "./support/scenarios.ts";

const titleModel = {
  providerInstanceId: "codex-main",
  modelId: "gpt-6.1-sol",
  modelOptions: [{ id: "reasoning", value: "low" }],
};

async function runTitleSetting(baseUrl: string | undefined, input?: UpdateRunTitleSettingInput) {
  const response = await fetch(new URL("/api/settings/run-titles", baseUrl), {
    method: input ? "PUT" : "GET",
    headers: { "X-Factory-Request": "1", "Content-Type": "application/json" },
    ...(input ? { body: JSON.stringify(input) } : {}),
  });
  const result = (await response.json()) as Result<RunTitleSetting>;
  assert(result.ok, JSON.stringify(result));
  return result.value;
}

/** Run titles Settings opened with generation saved off. */
async function openRunTitlesOff(app: App, screen: Screen) {
  await runTitleSetting(app.baseUrl, { enabled: false, model: null });
  await app.open("/settings/run-titles");
  const generation = screen.getByRole("region", "Generation");
  return { generation, toggle: generation.getByRole("switch", "Generate Run titles") };
}

async function chooseCodex(generation: ReturnType<Screen["getByRole"]>, screen: Screen) {
  await generation.getByRole("combobox", /^Provider: /).tap();
  await screen.getByRole("option", "Codex", { exact: true }).tap();
  await expect(screen.getByText("Not saved yet")).toHaveCount(0);
}

beforeEach(async ({ browser }) => {
  await browser.setViewport({ width: 1440, height: 900 });
});

test("turning on Run title generation without a provider stays on this page, unsaved", async ({
  app,
  screen,
}) => {
  // Arrange
  const { generation, toggle } = await openRunTitlesOff(app, screen);
  await expect(generation.getByRole("combobox", /^Provider: /)).toHaveCount(0);

  // Act
  await toggle.tap();

  // Assert
  await expect(toggle).toBeChecked();
  await expect(screen.getByText("Not saved yet")).toBeVisible();
  expect(await runTitleSetting(app.baseUrl)).toMatchObject({ enabled: false, model: null });
});

test("with no provider in T3 Code, the Provider list says so instead of showing an empty list", async ({
  app,
  screen,
  fixture,
}) => {
  // Arrange
  await fixture.runImagesAndTitles.noProviders();
  const { generation, toggle } = await openRunTitlesOff(app, screen);
  await toggle.tap();
  await expect(toggle).toBeChecked();

  // Act
  await generation.getByRole("combobox", /^Provider: /).tap();

  // Assert
  const list = screen.getByRole("dialog", "Provider", { exact: true });
  await expect(list.getByRole("status")).toHaveText("T3 Code offers no providers");
  await expect(screen.getByRole("listbox")).toHaveCount(0);
  await expect(screen.getByRole("option")).toHaveCount(0);
  await app.screenshot("run-titles-no-providers");
});

test("choosing a provider after turning Run title generation on saves it", async ({
  app,
  screen,
}) => {
  // Arrange
  const { generation, toggle } = await openRunTitlesOff(app, screen);
  await toggle.tap();
  await expect(screen.getByText("Not saved yet")).toBeVisible();

  // Act
  await chooseCodex(generation, screen);

  // Assert
  expect(await runTitleSetting(app.baseUrl)).toMatchObject({
    enabled: true,
    model: { providerInstanceId: "codex-main", modelId: "gpt-6.1-sol" },
  });
});

test("saved Run title generation opens on with its model", async ({ app, screen }) => {
  // Arrange
  await runTitleSetting(app.baseUrl, { enabled: true, model: titleModel });

  // Act
  await app.open("/settings/run-titles");

  // Assert
  const generation = screen.getByRole("region", "Generation");
  await expect(generation.getByRole("switch", "Generate Run titles")).toBeChecked();
  await expect(generation.getByRole("combobox", /^Model: GPT /)).toBeVisible();
  await app.screenshot("run-titles-host-on");
});

test("a Run started while Generate Run titles is on shows Generating title… until its generated title replaces the automatic title", async ({
  app,
  screen,
}) => {
  // Arrange
  const automaticTitle = "UI title journey · Rank exact project-name matches first";
  const generatedTitle = "UI generated · Exact matches first";
  await runTitleSetting(app.baseUrl, { enabled: true, model: titleModel });
  await openComposerWithFlow(app, screen, "Demo · Focused change");
  await screen
    .getByLabel("Initial prompt", { exact: false })
    .fill(`${automaticTitle}\nKeep the current order for every other result.`);
  await screen.getByRole("button", "Start", { exact: true }).tap();
  await expect(screen.getByRole("heading", automaticTitle, { exact: true })).toBeVisible();
  const runRow = screen.getByRole("navigation", "Open Runs").getByRole("link", /UI title journey/);
  await expect(runRow.getByText("Generating title…")).toBeVisible();
  await expect(screen.getByText("Generating title…")).toHaveCount(2);
  await app.screenshot("run-title-generating");
  const run = await findRun(app.baseUrl, automaticTitle);

  // Act: the title thread submits its title through factory_set_run_title.
  await applyRunState(app, run.id, "generated title applied", generatedTitle);

  // Assert
  await expect(screen.getByRole("heading", generatedTitle, { exact: true })).toBeVisible();
  await expect(screen.getByText("Generating title…")).toHaveCount(0);
  await expect(
    screen.getByRole("navigation", "Open Runs").getByRole("link", /UI generated · Exact matches/),
  ).toBeVisible();
  await expect(screen.getByRole("button", /^Run title, applied/)).toContainText(
    `Title · applied · ${generatedTitle}`,
  );
  expect((await readHistoryRun(app.baseUrl, run.id)).titleGeneration).toMatchObject({
    state: "applied",
    automaticTitle,
    generatedTitle,
  });
  await app.screenshot("run-title-applied");
  await archiveJourneyRun(app.baseUrl, run.id);
});

test("an issue-only composer Start shows its repository-qualified title and keeps it after reload", async ({
  app,
  screen,
}) => {
  // Arrange
  await runTitleSetting(app.baseUrl, { enabled: true, model: titleModel });
  await openComposerWithFlow(app, screen, "Demo · Focused change");
  await screen
    .getByLabel("Initial prompt", { exact: false })
    .fill("https://github.com/agent-easel/agent-easel/issues/17");

  // Act
  await screen.getByRole("button", "Start", { exact: true }).tap();

  // Assert
  await expect(
    screen.getByRole("heading", "agent-easel/agent-easel#17", { exact: true }),
  ).toBeVisible();
  const run = await findRun(app.baseUrl, "agent-easel/agent-easel#17");
  expect((await readHistoryRun(app.baseUrl, run.id)).titleGeneration).toMatchObject({
    state: "applied",
    generatedTitle: "agent-easel/agent-easel#17",
    threadLink: null,
  });
  await app.open(`/runs/${run.id}`);
  await expect(
    screen.getByRole("heading", "agent-easel/agent-easel#17", { exact: true }),
  ).toBeVisible();
  await app.screenshot("run-title-issue-fallback");
  await archiveJourneyRun(app.baseUrl, run.id);
});

test("pressing a Run's title line opens its title details with the title thread link and leaves Follow active as it was", async ({
  app,
  screen,
}) => {
  // Arrange
  const seeded = await findRun(
    app.baseUrl,
    "Demo · Generated title · Exact matches first in search",
  );
  const { titleGeneration } = await readHistoryRun(app.baseUrl, seeded.id);
  assert(titleGeneration?.threadLink);
  await app.open(`/runs/${seeded.id}`);
  const canvas = screen.getByRole("region", "Execution canvas");
  await expect(canvas).toHaveAttribute("data-following", "true");

  // Act
  await screen.getByRole("button", /^Run title, applied/).tap();

  // Assert
  const details = screen
    .getByRole("complementary", "Run inspector")
    .getByRole("region", "Run title details");
  await expect(details.getByRole("link", "Open in T3 Code")).toHaveAttribute(
    "href",
    titleGeneration.threadLink,
  );
  await expect(screen.getByRole("button", /^Run title, applied/)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(canvas).toHaveAttribute("data-following", "true");
  await app.screenshot("run-title-details");
});

async function saveLanguageModel(app: App, model: string | null) {
  const url = new URL("/api/chat-control/model", app.baseUrl);
  const current = (await (await fetch(url)).json()) as Result<{
    configuration: { revision: number };
  }>;
  assert(current.ok);
  const saved = await fetch(url, {
    method: "PUT",
    headers: { "X-Factory-Request": "1", "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: current.value.configuration.revision,
      providerKind: "openai-compatible",
      baseUrl: "http://127.0.0.1:9876/v1",
      model,
      key: { kind: "remove" },
    }),
  });
  assert(saved.ok);
}

test("an incomplete Language model leaves the active T3 choice unchanged", async ({
  app,
  screen,
}) => {
  await saveLanguageModel(app, null);
  await runTitleSetting(app.baseUrl, { enabled: true, model: titleModel });
  await app.open("/settings/run-titles");
  await screen.getByRole("radio", "Language model").tap();
  await expect(screen.getByText("Not saved yet")).toBeVisible();
  await expect(screen.getByText("Set up the Language model first")).toBeVisible();
  expect(await runTitleSetting(app.baseUrl)).toMatchObject({ mode: "t3", model: titleModel });
  await app.screenshot("run-titles-not-set-up");
  await screen.getByRole("button", "Open Language model").tap();
  await expect(screen.getByLabel("Base URL")).toBeVisible();
});

test("the shared Language model works without a T3 selection and stays selected while off", async ({
  app,
  screen,
  browser,
}) => {
  await saveLanguageModel(app, "claude-sonnet-4-5");
  const { toggle, generation } = await openRunTitlesOff(app, screen);
  await toggle.tap();
  const choice = generation.getByRole("radio", "Language model");
  await choice.tap();
  await expect(generation.getByText("claude-sonnet-4-5")).toBeVisible();
  await expect(toggle).toBeEnabled();
  await app.screenshot("run-titles-direct");
  await browser.setViewport({ width: 1024, height: 700 });
  await app.screenshot("run-titles-small");
  await browser.setViewport({ width: 1440, height: 900 });
  await toggle.tap();
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeEnabled();
  await expect(choice).toBeDisabled();
  await expect(generation.getByRole("button", "Open Language model")).toBeEnabled();
  await app.screenshot("run-titles-direct-off");
  await toggle.tap();
  await expect(choice).toBeEnabled();
  await expect(toggle).toBeChecked();
  await saveLanguageModel(app, null);
  await browser.reload();
  await expect(screen.getByText("Needs setup")).toBeVisible();
  await app.screenshot("run-titles-needs-setup");
});

test("an approved device moves Run titles from the Language model to T3 Code", async ({
  app,
  screen,
}) => {
  // Arrange
  await saveLanguageModel(app, "claude-sonnet-4-5");
  await runTitleSetting(app.baseUrl, { enabled: true, mode: "direct", model: null });
  await openRemoteBrowser(app);
  await openApproved(app, "/settings/run-titles");
  const generation = screen.getByRole("region", "Generation");
  await expect(generation.getByText("claude-sonnet-4-5")).toBeVisible();
  await expect(generation.getByRole("button", "Open Language model")).toBeEnabled();
  await app.screenshot("run-titles-direct-remote");

  // Act
  await generation.getByRole("radio", "T3 Code").tap();
  await chooseCodex(generation, screen);

  // Assert
  expect(await runTitleSetting(app.baseUrl)).toMatchObject({
    enabled: true,
    mode: "t3",
    model: { providerInstanceId: "codex-main" },
  });
});

test("an approved client reads the latest title diagnostic and turns Generate Run titles off", async ({
  fixture,
  app,
  screen,
}) => {
  // Arrange
  await fixture.runImagesAndTitles.titleDiagnostic();
  await runTitleSetting(app.baseUrl, { enabled: true, model: titleModel });
  await openRemoteBrowser(app);
  await openApproved(app, "/settings/run-titles");
  const toggle = screen
    .getByRole("region", "Generation")
    .getByRole("switch", "Generate Run titles");
  await expect(toggle).toBeChecked();
  const latest = screen
    .getByRole("status")
    .filter({ hasText: /Run EASEL-\d+ kept its first-line title/ });
  await expect(latest.getByText(/Title generation was skipped ·/)).toBeVisible();
  await latest.getByRole("button", "Technical details").tap();
  await expect(latest.getByText(/T3 Code does not offer gpt-6\.1-luna for Codex\./)).toBeVisible();
  await app.screenshot("run-titles-approved-client");

  // Act
  await toggle.tap();

  // Assert
  await expect(toggle).not.toBeChecked();
  await expect.poll(async () => (await runTitleSetting(app.baseUrl)).enabled).toBe(false);
});
