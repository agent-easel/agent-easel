import { confirmSettlement } from "./support/run-history.ts";
import { test } from "./support/test.ts";
import assert from "node:assert/strict";
import type { Browser } from "@e2e-dev/web";
import { expect, type App, type Screen } from "e2e";
import { findArchivedRun, findRun, readHistoryRun } from "./support/run-history.ts";
import { liveRun } from "./support/live.ts";
import { shortcutMod } from "./support/keyboard-shortcuts.ts";
import { applyRunState, prepareScenario } from "./support/scenarios.ts";
import type { Fixture } from "./support/fixture/handle.ts";
import {
  openSidebarAction,
  expectFlatSearch,
  matchingSidebarTitles,
  prepareSidebarPreview,
  badgeRunTitles,
  prepareSidebarRun,
  openDesktopWindow,
  routeWindow,
} from "./support/sidebar.ts";

const snoozedTitle = "Demo · Snoozed · Navigation research";
const workingTitle = "Demo · Working · Improve the project picker";
// Earlier journeys replace the T3 authorization the Demo Runs started under, and Settle refuses
// such a Run, so Settle journeys use the scenario copy started under the current authorization.
const settleTitle = "UI worker · Snoozed · Navigation research";
const attentionBadge =
  '[data-slot="status-badge"]:is([data-kind="needs-input"], [data-kind="problem"])';

test("a Waiting Run with a waiting marker and no attention badge has no sidebar activity icon", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { id } = await findRun(app.baseUrl, "Demo · Waiting · Release notes settle before review");
  await browser.setViewport({ width: 1440, height: 1100 });
  await app.open("/runs/new");
  const open = screen.getByRole("navigation", "Open Runs");

  // Assert
  const row = `#run-row-${id}`;
  await expect(
    open.getByRole("link", /Release notes settle before review.*Waiting$/),
  ).toBeVisible();
  await expect(browser.locator(`${row} [data-step-marker="waiting"]`)).toBeVisible();
  await expect(browser.locator(`${row} ${attentionBadge}`)).toHaveCount(0);
  await expect(browser.locator(`${row} [data-run-activity]`)).toHaveCount(0);
  await app.screenshot("sidebar-activity-glyphs");
});

test("wheeling over the sidebar footer keeps the Run page pinned to the viewport", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.setViewport({ width: 1440, height: 600 });
  const title = "Demo · Parallel review from one prompt";
  const run = await findRun(app.baseUrl, title);
  await app.open(`/runs/${run.id}`);
  await expect(screen.getByRole("heading", title, { exact: true })).toBeVisible();
  const footer = screen.getByRole("navigation", "Sidebar footer");
  await footer.hover();

  // Act
  await browser.mouse.wheel(0, 220);

  // Assert
  expect(
    await browser.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { scrollTop, scrollHeight, clientHeight } = document.documentElement;
      return { scrollTop, overflow: scrollHeight - clientHeight };
    }),
  ).toEqual({ scrollTop: 0, overflow: 0 });
  const bounds = await footer.boundingBox();
  expect(bounds!.y + bounds!.height).toBe(600);
});

test("a Demo Run row shows its step strip under the title and clicking the strip opens the Run", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const run = await findRun(app.baseUrl, workingTitle);
  const current = run.steps.items.find((step) => step.state === "working");
  assert(current, "Expected the working Demo Run to have a current step");
  await browser.setViewport({ width: 1440, height: 900 });
  await app.open("/runs/new");
  const row = browser.locator(`#run-row-${run.id}`);
  const strip = browser.locator(`#run-row-${run.id} [data-step-strip]`);
  await expect(strip).toBeVisible();

  // Act
  await strip.tap();

  // Assert
  await expect(screen.getByRole("heading", workingTitle, { exact: true })).toBeVisible();
  await expect(row).toHaveAttribute("aria-current", "page");
  await expect(strip).toHaveAttribute("aria-hidden", "true");
  await expect(strip).toHaveText(current.name);
  await expect(browser.locator(`#run-row-${run.id} [data-step-marker]`)).toHaveCount(
    run.steps.items.length + Number(run.steps.end !== null),
  );
  const title = await row.getByText(workingTitle, { exact: true }).boundingBox();
  const stripBox = await strip.boundingBox();
  expect(stripBox!.y).toBeGreaterThanOrEqual(title!.y + title!.height);
  expect(stripBox!.height).toBeLessThanOrEqual(12);
  const meta = await browser.locator(`#run-row-${run.id} [data-run-row-meta]`).boundingBox();
  expect(meta!.y).toBeGreaterThanOrEqual(stripBox!.y + stripBox!.height);
  await app.screenshot("sidebar-step-strip");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-step-strip-dark");
});

function stripContainerWidth(browser: Browser, width: number) {
  return browser.evaluate(
    `document.documentElement.style.setProperty('--factory-sidebar-width', '${width}px')`,
  );
}

async function expectStripOnOneLine(browser: Browser, id: string) {
  const fit = await browser.evaluate<{ overflow: number; height: number; aligned: boolean }>(
    `(() => {
      const strip = document.querySelector('#run-row-${id} [data-step-strip]');
      const markers = [...strip.querySelectorAll('[data-step-marker], [data-step-overflow]')];
      const centers = markers.map(node => { const box = node.getBoundingClientRect(); return box.y + box.height / 2; });
      return {
        overflow: strip.scrollWidth - strip.clientWidth,
        height: strip.getBoundingClientRect().height,
        aligned: centers.every(y => Math.abs(y - centers[0]) < 1),
      };
    })()`,
  );
  expect(fit).toEqual({ overflow: 0, height: 12, aligned: true });
}

test("the strip keeps a visible label and folds into +N on one line at narrow container widths", async ({
  app,
  screen,
  browser,
  fixture,
}) => {
  // Arrange
  const { id } = await fixture.stripOverflow.create();
  await browser.setViewport({ width: 720, height: 900 });
  await app.open("/runs/new");
  await screen.getByRole("textbox", "Search Runs").fill("Strip overflow 857");
  const root = `#run-row-${id}`;
  const chip = browser.locator(`${root} [data-step-overflow]`);
  const label = browser.locator(`${root} [data-step-label]`);
  const labelWidth = () =>
    browser.evaluate<{ visible: number; truncated: boolean }>(
      `(() => { const label = document.querySelector('${root} [data-step-label]'); return { visible: label.getBoundingClientRect().width, truncated: label.scrollWidth > label.clientWidth }; })()`,
    );

  // Act
  await stripContainerWidth(browser, 340);

  // Assert
  await expect(chip).toHaveCount(0);
  await expect(browser.locator(`${root} [data-step-marker]`)).toHaveCount(25);
  await expect.poll(async () => (await labelWidth()).truncated).toBe(true);
  expect((await labelWidth()).visible).toBeGreaterThanOrEqual(24);
  await expectStripOnOneLine(browser, id);
  await app.screenshot("sidebar-strip-overflow-340");

  await stripContainerWidth(browser, 300);
  await expect(chip).toHaveText("+23");
  expect((await labelWidth()).visible).toBeGreaterThanOrEqual(24);
  await expectStripOnOneLine(browser, id);
  await app.screenshot("sidebar-strip-overflow-300");

  await stripContainerWidth(browser, 280);
  await expect(chip).toHaveText("+23");
  expect((await labelWidth()).visible).toBeGreaterThanOrEqual(24);
  await expectStripOnOneLine(browser, id);
  await app.screenshot("sidebar-strip-overflow-280");

  await stripContainerWidth(browser, 224);
  await expect(chip).toHaveText("+23");
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute("data-step-overflow", "passive");
  await expect(browser.locator(`${root} [data-step-marker="working"]`)).toHaveCount(1);
  await expect(browser.locator(`${root} [data-step-marker="endOpen"]`)).toHaveCount(1);
  await expect(label).toContainText("A deliberately long current step label");
  expect((await labelWidth()).visible).toBeGreaterThanOrEqual(24);
  expect(
    await browser.evaluate(`(() => {
      const chip = document.querySelector('${root} [data-step-overflow]');
      const style = getComputedStyle(chip);
      return {
        size: style.fontSize,
        weight: style.fontWeight,
        padding: style.paddingLeft,
        radius: style.borderRadius,
        overflow: chip.scrollWidth - chip.clientWidth,
      };
    })()`),
  ).toEqual({ size: "8.5px", weight: "500", padding: "3px", radius: "4px", overflow: 0 });
  await expect(browser.locator(`${root} [data-step-strip] :is(a, button, [tabindex])`)).toHaveCount(
    0,
  );
  await expectStripOnOneLine(browser, id);
  await app.screenshot("sidebar-strip-overflow-224");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-strip-overflow-224-dark");

  await stripContainerWidth(browser, 340);
  await expect(chip).toHaveCount(0);
  await expect(browser.locator(`${root} [data-step-marker]`)).toHaveCount(25);
  await expectStripOnOneLine(browser, id);
});

const markerStyle = (id: string, property: "opacity" | "animationName", which: string) =>
  `getComputedStyle(document.querySelector('#run-row-${id} ${which}')).${property}`;

const endedTitle = "Demo · Ended · Approved without the required release notes link";

async function expectDimmedStillMarkers(browser: Browser, id: string) {
  const marker = "[data-step-marker]:not([data-step-attention])";
  await expect(browser.locator(`#run-row-${id} ${marker}`).first()).toBeVisible();
  expect(await browser.evaluate(markerStyle(id, "opacity", marker))).toBe("0.55");
  expect(await browser.evaluate(markerStyle(id, "animationName", marker))).toBe("none");
}

test("a Settled row's strip label replaces the ending badge", async ({ app, screen, browser }) => {
  // Arrange
  const { id } = await findRun(app.baseUrl, endedTitle);
  await browser.setViewport({ width: 1440, height: 1100 });
  await app.open("/runs/new");

  // Act
  await screen.getByRole("button", /^Settled \d+$/).tap();

  // Assert
  const row = browser.locator(`#run-row-${id}`);
  await expect(browser.locator(`#run-row-${id} [data-step-marker="endReached"]`)).toBeVisible();
  await expect(browser.locator(`#run-row-${id} [data-run-activity="settled"]`)).toBeVisible();
  await expect(browser.locator(`#run-row-${id} [data-step-label]`)).toHaveText("Approved");
  await expect(browser.locator(`#run-row-${id} [data-step-label]`)).toHaveAttribute(
    "data-step-label",
    "success",
  );
  await expect(browser.locator(`#run-row-${id} [data-run-row-meta]`)).not.toContainText("Approved");
  await expect(row).toContainText("ended Approved");
  await app.screenshot("sidebar-settled-strip-label");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-settled-strip-label-dark");
});

test("Snoozed and Settled rows dim their dots and never spin", async ({ app, screen, browser }) => {
  // Arrange
  await prepareSidebarRun(app.baseUrl, snoozedTitle, "snooze");
  const snoozed = await findRun(app.baseUrl, snoozedTitle);
  const settled = await findRun(app.baseUrl, endedTitle);
  await browser.setViewport({ width: 1440, height: 1100 });
  await browser.emulateMedia({ reducedMotion: "no-preference" });
  await app.open("/runs/new");

  // Act
  await screen.getByRole("button", /^Snoozed 1$/).tap();
  await screen.getByRole("button", /^Settled \d+$/).tap();

  // Assert
  await expectDimmedStillMarkers(browser, snoozed.id);
  await expectDimmedStillMarkers(browser, settled.id);
  await app.screenshot("sidebar-muted-rows");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-muted-rows-dark");
});

test("the working dot rotates in the strip and the preview until motion is reduced", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { row, preview } = await prepareSidebarPreview(
    { app, screen, browser },
    workingTitle,
    true,
  );
  const { id } = await findRun(app.baseUrl, workingTitle);
  const workingDot = `#run-row-${id} [data-step-marker="working"]`;
  const dots = [
    workingDot,
    '[data-slot="tooltip-content"] [data-step-preview] [data-step-marker="working"]',
  ];
  const animations = () =>
    browser.evaluate(
      `${JSON.stringify(dots)}.map((dot) => getComputedStyle(document.querySelector(dot)).animationName)`,
    );
  await expect(row).toBeVisible();
  await expect(row).toHaveAccessibleName(/Working$/);
  await expect(browser.locator(workingDot)).toBeVisible();
  await expect(browser.locator(`#run-row-${id} ${attentionBadge}`)).toHaveCount(0);
  await expect(browser.locator(`#run-row-${id} [data-run-activity]`)).toHaveCount(0);
  await expect(preview).toBeVisible();

  // Act
  await browser.emulateMedia({ reducedMotion: "no-preference" });
  const moving = await animations();
  await browser.emulateMedia({ reducedMotion: "reduce" });
  const still = await animations();
  const boxes = await browser.evaluate(
    `${JSON.stringify(dots)}.map((dot) => { const { width, height } = document.querySelector(dot).getBoundingClientRect(); return [width, height]; })`,
  );

  // Assert
  expect(moving).toEqual(["spin", "spin"]);
  expect(still).toEqual(["none", "none"]);
  expect(boxes).toEqual([
    [8, 8],
    [8, 8],
  ]);
  await app.screenshot("sidebar-working-spinner");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-working-spinner-dark");
});

async function expectStateNamedOnce(browser: Browser, id: string, marker: string, kind: string) {
  const row = `#run-row-${id}`;
  await expect(
    browser.locator(`${row} [data-step-marker="${marker}"][data-step-attention]`),
  ).toBeVisible();
  await expect(browser.locator(`${row} [data-step-label]`)).toHaveAttribute(
    "data-step-label",
    "default",
  );
  await expect(
    browser.locator(`${row} [data-slot="status-badge"][data-kind="${kind}"]`),
  ).toHaveCount(1);
  await expect(browser.locator(`${row} [data-run-activity]`)).toHaveCount(0);
}

test("an attention row names its state in one badge beside a neutral label and a coloured dot", async ({
  app,
  browser,
}) => {
  // Arrange
  const review = await findRun(app.baseUrl, "Demo · Waiting for your review");
  const problem = await findRun(app.baseUrl, "Demo · Problem · Search checks failed");
  await browser.setViewport({ width: 1440, height: 1100 });
  await app.open("/runs/new");

  // Assert
  await expect(browser.locator(`#run-row-${review.id}`)).toHaveAccessibleName(
    /Demo · Waiting for your review.*Waiting$/,
  );
  await expectStateNamedOnce(browser, review.id, "needsInput", "needs-input");
  await expectStateNamedOnce(browser, problem.id, "problem", "problem");
  await app.screenshot("sidebar-attention-strip");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-attention-strip-dark");
});

test("the Run preview opens to the right of its row", async ({ app, screen, browser }) => {
  // Arrange
  const { row, preview } = await prepareSidebarPreview({ app, screen, browser }, workingTitle);

  // Act
  await row.hover();

  // Assert
  await expect(preview).toBeVisible();
  await app.screenshot("sidebar-row-preview");
  await expect(preview).toHaveAttribute("data-side", "right");
  const rowBox = await row.boundingBox();
  const previewBox = await preview.boundingBox();
  expect(previewBox!.x).toBeGreaterThanOrEqual(rowBox!.x + rowBox!.width);
  const viewportHeight = await browser.evaluate("window.innerHeight");
  assert(typeof viewportHeight === "number");
  const expectedTop = Math.max(8, Math.min(rowBox!.y, viewportHeight - previewBox!.height - 8));
  expect(Math.abs(previewBox!.y - expectedTop)).toBeLessThan(10);
  await expect(row).toContainText("feature/project-picker-empty-state-and-keyboard-navigation");
  await expect(row.getByLabel(/pull requests/)).toHaveCount(0);
  await expect(preview).toContainText("Demo · Focused change");
});

const previewRoot = '[data-slot="tooltip-content"]';

test("the Run preview names Needs input once and folds the steps not reached into one last line", async ({
  app,
  screen,
  browser,
  fixture,
}) => {
  // Arrange
  const { id } = await fixture.stripOverflow.create();
  await applyRunState(app, id, "working reported and idle", "Which label should I keep?");
  const { row, preview } = await prepareSidebarPreview(
    { app, screen, browser },
    "Strip overflow 857",
  );
  await expect(browser.locator(`#run-row-${id} [data-step-marker="needsInput"]`)).toBeVisible();

  // Act
  await row.hover();

  // Assert
  await expect(preview).toBeVisible();
  await expect(browser.locator(`${previewRoot} [data-run-preview-status]`)).toHaveText(
    "Needs input",
  );
  const steps = browser.locator(`${previewRoot} [data-step-preview]`);
  const rows = browser.locator(`${previewRoot} [data-step-preview] li`);
  await expect(steps).not.toContainText("Needs input");
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toHaveText("24 steps not reached");
  await app.screenshot("sidebar-preview-needs-input");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-preview-needs-input-dark");
});

test("the Run preview names Problem once and leaves no empty state on its step", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { row } = await prepareSidebarPreview(
    { app, screen, browser },
    "Demo · Problem · Search checks failed",
  );

  // Act
  await row.hover();

  // Assert
  await expect(browser.locator(`${previewRoot} [data-run-preview-status]`)).toHaveText("Problem");
  await expect(
    browser.locator(`${previewRoot} [data-step-marker="problem"][data-step-attention]`),
  ).toBeVisible();
  await expect(browser.locator(`${previewRoot} [data-step-preview-state]`)).toHaveCount(0);
  await app.screenshot("sidebar-preview-problem");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-preview-problem-dark");
});

function pullRequestStatePosition(browser: Browser, root: string, name: string) {
  return browser.evaluate<{ sameLine: boolean; after: boolean }>(
    `(() => {
      const nodes = [...document.querySelectorAll('${root} *')];
      const number = nodes.find(node => !node.children.length && node.textContent === '${name}')
        ?? nodes.find(node => node.matches('a') && node.textContent === '${name}');
      const state = number.nextElementSibling;
      if (!/open/.test(state.textContent)) throw new Error('No state beside ${name}');
      const a = number.getBoundingClientRect(), b = state.getBoundingClientRect();
      return {
        sameLine: Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) < 4,
        after: b.left >= a.right - 1,
      };
    })()`,
  );
}

test("a pull request's number and state share a line in the preview and the Run inspector", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const title = "Demo · Parallel review from one prompt";
  const { row, preview } = await prepareSidebarPreview({ app, screen, browser }, title);

  // Act
  await row.hover();

  // Assert
  await expect(preview).toContainText("example/atlas #42 · open");
  const shared = { sameLine: true, after: true };
  expect(await pullRequestStatePosition(browser, previewRoot, "example/atlas #42")).toEqual(shared);
  await app.screenshot("sidebar-preview-pull-requests");
  await row.tap();
  const repositories = screen.getByRole("region", "Run repositories");
  await expect(repositories).toContainText("example/atlas #42 · open");
  await expect(
    repositories.getByRole("link", "example/atlas #42", { exact: true }),
  ).toHaveAttribute("href", "https://github.com/example/atlas/pull/42");
  expect(
    await pullRequestStatePosition(browser, '[aria-label="Run repositories"]', "example/atlas #42"),
  ).toEqual(shared);
  await app.screenshot("run-inspector-pull-requests");
});

test("hovering a Demo Run row shows its Steps list and the row's name carries the step summary", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { steps: summary } = await findRun(app.baseUrl, workingTitle);
  const current = summary.items.find((item) => item.state === "working");
  assert(current, "Expected the working Demo Run to have a current step");
  const { row } = await prepareSidebarPreview({ app, screen, browser }, workingTitle);

  // Act
  await row.hover();

  // Assert
  const list = `${previewRoot} [data-step-preview]`;
  const steps = browser.locator(list);
  const first = browser.locator(`${list} li:first-child`);
  await expect(steps).toBeVisible();
  await expect(steps).toContainText(/steps/i);
  await expect(first).toContainText(current.name);
  await expect(first).not.toContainText("Working");
  await expect(browser.locator(`${previewRoot} [data-run-preview-status]`)).toHaveText("Working");
  await expect(browser.locator(`${list} [data-step-marker]`).first()).toBeVisible();
  await expect(browser.locator(`${list} :is(a, button, [tabindex])`)).toHaveCount(0);
  await expect(steps).not.toContainText(/step \d+ of \d+|\b\d+\/\d+\b/i);
  await expect(row).toHaveAccessibleName(new RegExp(`Working: ${current.name}`));
  await app.screenshot("sidebar-row-preview-steps");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-row-preview-steps-dark");
});

test("opening Run actions dismisses the preview and menu hover keeps it closed", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { row, preview } = await prepareSidebarPreview(
    { app, screen, browser },
    workingTitle,
    true,
  );

  // Act
  await row.secondaryTap();
  await screen.getByRole("menuitem", "Rename", { exact: false }).hover();

  // Assert
  await expect(screen.getByRole("menu")).toBeVisible();
  await app.screenshot("sidebar-row-context-menu");
  await expect(preview).toBeHidden();
});

test("Copy in a Run row menu puts the Run ID on the clipboard", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const run = await findRun(app.baseUrl, workingTitle);
  await browser.setViewport({ width: 1440, height: 900 });
  await app.open("/runs/new");
  await screen.getByRole("link").filter({ hasText: workingTitle }).secondaryTap();
  await screen.getByRole("menuitem", "Copy", { exact: true }).hover();

  // Act
  await screen.getByRole("menuitem", "Run ID", { exact: true }).tap();

  // Assert
  await expect(screen.getByRole("menu")).toHaveCount(0);
  expect(await browser.evaluate("navigator.clipboard.readText()")).toBe(run.id);
});

test("restoring the last snoozed Run hides its group and focuses the restored row", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { toggle, actions } = await openSidebarAction(
    { app, screen, browser },
    snoozedTitle,
    "snooze",
  );
  await app.screenshot("snoozed-before-restore");

  // Act
  await screen.getByRole("menuitem", "Restore", { exact: true }).tap();

  // Assert
  await expect(toggle).toBeHidden();
  await expect(actions).toBeFocused();
  await expect(
    screen.getByRole("navigation", "Open Runs").getByRole("link", /Demo · Snoozed/),
  ).toBeVisible();
  await app.screenshot("snoozed-empty-hidden");
  expect((await findRun(app.baseUrl, snoozedTitle)).presentation.snoozed).toBe(false);
});

test("snoozing a restored Run restores its group expansion and focuses the toggle", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { toggle, actions } = await openSidebarAction(
    { app, screen, browser },
    snoozedTitle,
    "snooze",
  );
  await screen.getByRole("menuitem", "Restore", { exact: true }).tap();
  await expect(toggle).toBeHidden();
  // The open menu hides background roles before Restore finishes moving and focusing the row.
  await expect(
    screen.getByRole("navigation", "Open Runs").getByRole("link").filter({ hasText: snoozedTitle }),
  ).toBeFocused();
  await actions.secondaryTap();

  // Act
  await screen.getByRole("menuitem", "Snooze", { exact: true }).tap();

  // Assert
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(
    screen.getByRole("navigation", "Snoozed Runs").getByRole("link", /Demo · Snoozed/),
  ).toBeVisible();
  await app.screenshot("snoozed-returned-expanded");
  expect((await findRun(app.baseUrl, snoozedTitle)).presentation.snoozed).toBe(true);
});

test("search combines drafts and all Run states in creation order", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.setViewport({ width: 1440, height: 1100 });
  await app.open("/runs/new");
  await screen.getByLabel("Initial prompt", { exact: false }).fill("Demo · Sidebar search draft");
  const snoozed = await findRun(app.baseUrl, snoozedTitle);
  await app.open(`/runs/${snoozed.id}`);
  await expect(screen.getByRole("link", /^Demo · Sidebar search draft\s*Draft$/)).toBeVisible();
  await app.open("/runs/new");
  const titles = await matchingSidebarTitles(app.baseUrl, "Demo ·");

  // Act
  await screen.getByRole("textbox", "Search Runs").fill("Demo ·");

  // Assert
  const open = screen.getByRole("navigation", "Open Runs");
  await expectFlatSearch(screen);
  await expect(open.getByRole("link")).toHaveCount(titles.length + 1);
  await expect(open.getByRole("link")).toContainText(["Demo · Sidebar search draft", ...titles]);
  await expect(open.getByText(`Runs · ${titles.length + 1}`)).toBeVisible();
  await expect(open.getByRole("link", /Demo · Snoozed/)).toBeVisible();
  await expect(open.getByRole("link", /Demo · Settled/)).toBeVisible();
  await app.screenshot("flat-search-muted-states");
});

test("a search with no match explains which Run fields search looks at", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.setViewport({ width: 1440, height: 900 });
  await app.open("/runs/new");
  const query = "No Run is titled this";

  // Act
  await screen.getByRole("textbox", "Search Runs").fill(query);

  // Assert
  const empty = screen.getByRole("navigation", "Open Runs").getByRole("status");
  await expect(empty).toContainText(`No Runs match "${query}"`);
  await expect(empty).toContainText(
    "Search looks at the Run number, title, Project, Flow and branch. Use EASEL-12 for one Run number.",
  );
  await app.screenshot("sidebar-search-no-match");
});

test("a chosen Project keeps the grouped list and outlasts clearing a number search", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.setViewport({ width: 1440, height: 900 });
  const { number } = await findRun(app.baseUrl, "Demo · Worktree · Search fix on its own branch");
  await app.open("/runs/new");
  const search = screen.getByRole("textbox", "Search Runs");
  await screen.getByRole("combobox", "Project: All Projects").tap();

  // Act
  await screen.getByRole("option", "Atlas demo").tap();

  // Assert
  const filter = screen.getByRole("combobox", "Project: Atlas demo");
  await expect(filter).toBeVisible();
  await expect(screen.getByRole("button", /^Settled \d+$/)).toBeVisible();
  await search.fill(`${number}`);
  await expect(
    screen.getByText(
      `EASEL-${number} finds Run ${number} only. ${number} also finds branches with ${number}.`,
    ),
  ).toBeVisible();
  await expect(
    screen.getByRole("navigation", "Open Runs").getByRole("link", /Search fix on its own branch/),
  ).toBeVisible();
  await app.screenshot("project-filter-number-search");
  await search.press("Escape");
  await expect(filter).toBeVisible();
  await expect(screen.getByRole("button", /^Settled \d+$/)).toBeVisible();
});

test("restore during search keeps focus on the matching row", async ({ app, screen, browser }) => {
  // Arrange
  const { actions } = await openSidebarAction(
    { app, screen, browser },
    snoozedTitle,
    "snooze",
    true,
  );

  // Act
  await screen.getByRole("menuitem", "Restore", { exact: true }).tap();

  // Assert
  await expect(actions).toBeFocused();
  await expectFlatSearch(screen);
  await app.screenshot("search-restore-row-focused");
});

test("snooze during search keeps focus on the matching row", async ({ app, screen, browser }) => {
  // Arrange
  const { actions } = await openSidebarAction(
    { app, screen, browser },
    snoozedTitle,
    "restore",
    true,
  );

  // Act
  await screen.getByRole("menuitem", "Snooze", { exact: true }).tap();

  // Assert
  await expect(actions).toBeFocused();
  await expectFlatSearch(screen);
  await app.screenshot("search-snooze-row-focused");
});

test("settle during search keeps focus on the matching row", async ({ app, screen, browser }) => {
  // Arrange
  await prepareScenario(app, "snoozed");
  const { actions } = await openSidebarAction(
    { app, screen, browser },
    settleTitle,
    "snooze",
    true,
  );

  // Act
  await screen.getByRole("menuitem", "Settle", { exact: true }).tap();
  await expect(
    screen.getByRole("alertdialog").getByRole("button", "Cancel", { exact: true }),
  ).toBeFocused();
  // The modal hides the underlying controls from the accessibility tree.
  await expect(browser.locator(`button[aria-label="Actions for ${settleTitle}"]`)).toBeEnabled();
  await app.screenshot("settle-confirmation-row-actions-released");
  await confirmSettlement(screen);

  // Assert
  await expect(actions).toBeFocused();
  await expectFlatSearch(screen);
  await app.screenshot("search-settle-row-focused");
});

test("Run rows name every branch search matches and count shared PRs once", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.setViewport({ width: 1440, height: 1100 });
  const title = "Demo · Parallel review from one prompt";
  const row = screen
    .getByRole("navigation", "Open Runs")
    .getByRole("link")
    .filter({ hasText: title });

  // Act
  await app.open("/runs/new");

  // Assert
  await expect(row).toContainText("review/keyboard-accessibility, review/project-picker");
  await expect(row.getByLabel("2 pull requests", { exact: true })).toBeVisible();
  await expect(screen.getByRole("button", `Actions for ${title}`)).toBeHidden();
});

test("Run repository details retain branch ownership and PR links after reload", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const title = "Demo · Parallel review from one prompt";
  const { row } = await prepareSidebarPreview({ app, screen, browser }, title);
  await row.tap();
  await expect(screen.getByRole("region", "Run repositories")).toBeVisible();

  // Act
  await browser.reload();

  // Assert
  const repositories = screen.getByRole("region", "Run repositories");
  await expect(repositories).toContainText("review/project-picker");
  await expect(repositories).toContainText("Code review");
  await expect(repositories).toContainText("review/keyboard-accessibility");
  await expect(repositories).toContainText("Accessibility review");
  const first = repositories.getByRole("link", "example/atlas #42", { exact: true });
  await expect(first).toHaveAttribute("href", "https://github.com/example/atlas/pull/42");
  await expect(first).toHaveAttribute("target", "_blank");
  const second = repositories.getByRole("link", "example/atlas #43", { exact: true });
  await expect(second).toHaveAttribute("href", "https://github.com/example/atlas/pull/43");
  await expect(second).toHaveAttribute("target", "_blank");
  await expect(repositories.getByRole("link")).toHaveCount(2);
  await app.screenshot("run-branches-and-pull-requests");
});

test("expanding Settled shows muted rows with the Run meta line", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.setViewport({ width: 1440, height: 1100 });
  await app.open("/runs/new");
  const row = screen
    .getByRole("navigation", "Settled Runs")
    .getByRole("link", /Demo · Settled · Clearer onboarding copy/);

  // Act
  await screen.getByRole("button", /^Settled \d+$/).tap();

  // Assert
  await expect(row).toBeVisible();
  await expect(row).toContainText("copy/welcome");
  await app.screenshot("sidebar-settled-rows");
});

test("expanded Settled stays pinned below the open Runs instead of scrolling them away", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange: a viewport shorter than the seeded open Runs.
  await browser.setViewport({ width: 1440, height: 700 });
  await app.open("/runs/new");
  const firstOpen = screen.getByRole("navigation", "Open Runs").getByRole("link").first();
  const settledRow = screen.getByRole("navigation", "Settled Runs").getByRole("link").first();

  // Act
  await screen.getByRole("button", /^Settled \d+$/).tap();

  // Assert: the open list and the Settled rows are both on screen at once.
  await expect(settledRow).toBeVisible();
  const open = await firstOpen.boundingBox();
  const settled = await settledRow.boundingBox();
  expect(open!.y).toBeGreaterThanOrEqual(0);
  expect(settled!.y + settled!.height).toBeLessThanOrEqual(700);
  await app.screenshot("sidebar-settled-pinned");
});

test("on a short sidebar the pinned groups yield so an open Run stays fully visible", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.setViewport({ width: 1440, height: 900 });
  await app.open("/runs/new");
  await screen.getByRole("button", /^Settled \d+$/).tap();
  const firstOpen = screen.getByRole("navigation", "Open Runs").getByRole("link").first();
  const firstGroup = screen.getByRole("button", /^(Snoozed|Settled) \d+$/).first();

  // Act: shrink the window below the open list plus the expanded groups.
  await browser.setViewport({ width: 1440, height: 220 });

  // Assert: the first open row is whole and above the pinned groups.
  const open = await firstOpen.boundingBox();
  const groups = await firstGroup.boundingBox();
  expect(open!.y).toBeGreaterThanOrEqual(0);
  expect(open!.y + open!.height).toBeLessThanOrEqual(groups!.y);
  await app.screenshot("sidebar-short-pinned-groups");
});

test("the Settled preview exposes the pull request details its row omits", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.setViewport({ width: 1440, height: 1100 });
  await app.open("/runs/new");
  await screen.getByRole("button", /^Settled \d+$/).tap();
  const row = screen
    .getByRole("navigation", "Settled Runs")
    .getByRole("link", /Demo · Settled · Clearer onboarding copy/);

  // Act
  await row.hover();

  // Assert
  const preview = browser.locator('[data-slot="tooltip-content"]');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("copy/welcome");
  await expect(preview).toContainText("example/atlas #41");
  await app.screenshot("sidebar-settled-preview");
});

test("cancelling Rename returns focus with Run state and attention available without a preview", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { row, preview } = await prepareSidebarPreview(
    { app, screen, browser },
    "Demo · Problem · Search checks failed",
  );
  await row.press("Shift+F10");
  await expect(screen.getByRole("menu")).toBeVisible();
  await screen.getByRole("menuitem", "Rename", { exact: false }).tap();
  await expect(screen.getByRole("dialog", "Rename Run")).toBeVisible();
  await expect(screen.getByRole("textbox", "Run title", { exact: true })).toBeFocused();

  // Act
  await screen.getByRole("button", "Cancel", { exact: true }).tap();

  // Assert
  await expect(row).toBeFocused();
  await expect(row).toHaveAccessibleName(
    /Demo · Problem · Search checks failed.*Problem.*,\s*(Idle|Observation unknown or stale)$/,
  );
  await expect(preview).toBeHidden();
});

/** Opens Run history by link and returns the lifecycle in its meta line. */
async function openRunLifecycle(app: App, screen: Screen, id: string) {
  await app.open(`/runs/${id}`);
  const status = screen.getByLabel("Run lifecycle", { exact: true });
  await expect(status).toHaveCount(1);
  return status;
}

test("an active Run's header states no work state while its row and Blocks show Needs input", async ({
  app,
  screen,
}) => {
  // Arrange
  // Other journeys answer or settle the Human review Run; this native question stays pending.
  const title = "Demo · Woke · A question about keyboard shortcuts";
  const row = screen.getByRole("navigation", "Open Runs").getByRole("link", new RegExp(title));

  // Act
  await app.open(`/runs/${(await findRun(app.baseUrl, title)).id}`);

  // Assert
  await expect(screen.getByRole("heading", title, { exact: true })).toBeVisible();
  await expect(screen.getByLabel("Run lifecycle", { exact: true })).toHaveText(/^Started /);
  await expect(row).toContainText("Needs input");
  await expect(
    screen.getByRole("region", "Execution canvas").getByText("Needs input", { exact: true }),
  ).toBeVisible();
  await app.screenshot("run-header-needs-input");
});

test("a working Run's header shows no Not live while its worker is freshly observed", async ({
  app,
  screen,
}) => {
  // Arrange
  // A restart or T3 outage earlier in the suite correctly leaves seeded Runs stale; this
  // journey's own worker was just observed.
  const id = await liveRun(app, "run-header-working");
  const run = await readHistoryRun(app.baseUrl, id);
  expect(run.blocks.find((block) => block.blockId === "worker")?.freshness).toBe("fresh");

  // Act
  await app.open(`/runs/${id}`);

  // Assert
  await expect(screen.getByRole("region", "Execution canvas")).toBeVisible();
  await expect(screen.getByRole("status", "Observation freshness")).toHaveCount(0);
  await app.screenshot("run-header-working");
});

test("a Settled Run shows its lifecycle time and selects its grouped sidebar row", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.setViewport({ width: 1440, height: 900 });
  const title = "Demo · Settled · Clearer onboarding copy";
  const canvas = screen.getByRole("region", "Execution canvas");

  // Act
  const status = await openRunLifecycle(app, screen, (await findRun(app.baseUrl, title)).id);

  // Assert
  await expect(status).toHaveText(/^Settled .+\d{2}:\d{2}/);
  await expect(
    screen.getByRole("navigation", "Settled Runs").getByRole("link", new RegExp(title)),
  ).toHaveAttribute("aria-current", "page");
  await expect(canvas.getByText("Finished", { exact: true })).toBeVisible();
  await app.screenshot("run-header-settled");
});

test("an Archived Run opened by link shows its lifecycle time and has no actions", async ({
  app,
  screen,
}) => {
  // Arrange
  const title = "Demo · Archived · Earlier navigation experiment";
  const found = await findArchivedRun(app.baseUrl, title);

  // Act
  const status = await openRunLifecycle(app, screen, found.id);

  // Assert
  await expect(status).toHaveText(/^Archived .+\d{2}:\d{2}/);
  await expect(screen.getByRole("button", "Run actions", { exact: true })).toHaveCount(0);
  await app.screenshot("run-header-archived");
});

// The native question stays pending through the suite (see the Needs input header journey).
const nativeQuestionTitle = "Demo · Woke · A question about keyboard shortcuts";

type DesktopWindow = Parameters<typeof openDesktopWindow>[0];

async function nativeQuestionRoute(window: DesktopWindow) {
  await openDesktopWindow(window);
  const run = await findRun(window.app.baseUrl, nativeQuestionTitle);
  const [matter] = run.attention.matters;
  assert(matter?.kind === "native-request" && matter.blockName);
  const route = { kind: "run", runId: run.id, blockId: matter.blockId } as const;
  return { run, blockName: matter.blockName, route };
}

const selectedBlock = '[aria-label="Execution canvas"] button[aria-pressed="true"]';

test("a notification route opens its Run with the Block of its one pending matter selected", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { run, blockName, route } = await nativeQuestionRoute({ app, screen, browser });

  // Act
  await routeWindow(browser, route);

  // Assert
  await expect(browser).toHaveURL(`/runs/${run.id}`);
  await expect(browser.locator(selectedBlock)).toContainText(blockName);
  await expect(screen.getByRole("link", "Open in T3 Code").nth(0)).toBeVisible();
  await app.screenshot("desktop-route-run-block");
});

test("a repeated notification route for the open Run selects its Block again after it was cleared", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const { blockName, route } = await nativeQuestionRoute({ app, screen, browser });
  await routeWindow(browser, route);
  await expect(browser.locator(selectedBlock)).toContainText(blockName);
  await browser.keyboard.press("Escape");
  await expect(browser.locator(selectedBlock)).toHaveCount(0);

  // Act
  await routeWindow(browser, route);

  // Assert
  await expect(browser.locator(selectedBlock)).toContainText(blockName);
});

const completedTitle = "Demo · Ended · Shipped while an alternative was stopped";

async function completionRoute({ app }: DesktopWindow) {
  const run = await findRun(app.baseUrl, completedTitle);
  return { kind: "run", runId: run.id, blockId: null, revealOverview: true } as const;
}

async function expectOverviewWithResult(screen: DesktopWindow["screen"]) {
  await expect(screen.getByRole("heading", "Overview", { exact: true })).toBeVisible();
  await expect(screen.getByRole("region", "Run result")).toBeVisible();
}

async function routedCompletion(window: DesktopWindow) {
  await openDesktopWindow(window);
  const route = await completionRoute(window);
  await routeWindow(window.browser, route);
  await expect(window.screen.getByRole("region", "Run result")).toBeVisible();
  return route;
}

test("a completion route opens the Run overview with its Result although the inspector was closed", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await browser.addInitScript(() => localStorage.setItem("factory.runInspectorOpen", "false"));
  await openDesktopWindow({ app, screen, browser });
  const route = await completionRoute({ app, screen, browser });

  // Act
  await routeWindow(browser, route);

  // Assert
  await expect(browser).toHaveURL(`/runs/${route.runId}`);
  await expectOverviewWithResult(screen);
  await app.screenshot("desktop-route-run-completion");
});

test("a repeated completion route for the open Run reopens the overview after the inspector was closed", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const route = await routedCompletion({ app, screen, browser });
  await screen.getByRole("button", "Toggle inspector", { exact: true }).tap();
  await expect(screen.getByRole("complementary", "Run inspector")).toHaveCount(0);

  // Act
  await routeWindow(browser, route);

  // Assert
  await expectOverviewWithResult(screen);
  await app.screenshot("desktop-route-run-completion-repeated-after-close");
});

test("a repeated completion route for the open Run shows the overview instead of a selected Block", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  const route = await routedCompletion({ app, screen, browser });
  await screen
    .getByRole("region", "Execution canvas")
    .getByRole("button", "Agent ", { exact: false })
    .first()
    .tap();
  await expect(browser.locator(selectedBlock)).toHaveCount(1);

  // Act
  await routeWindow(browser, route);

  // Assert
  await expect(browser.locator(selectedBlock)).toHaveCount(0);
  await expectOverviewWithResult(screen);
  await app.screenshot("desktop-route-run-completion-repeated-after-block");
});

test("a notification route to a Run that no longer exists shows it is unavailable", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await openDesktopWindow({ app, screen, browser });

  // Act
  await routeWindow(browser, { kind: "run", runId: "run-removed-since", blockId: null });

  // Assert
  await expect(screen.getByText("This Run does not exist.")).toBeVisible();
  await app.screenshot("desktop-route-run-missing");
});

test("Needs you lists exactly the Runs the Dock badge counts and clears a conflicting search", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await openDesktopWindow({ app, screen, browser });
  await screen.getByRole("textbox", "Search Runs").fill("Demo · Settled");
  const titles = await badgeRunTitles(app.baseUrl);
  expect(titles).toContain("Demo · Problem · Search checks failed");
  expect(titles).not.toContain(snoozedTitle);

  // Act
  await routeWindow(browser, { kind: "needs-you" });

  // Assert
  await expect(screen.getByRole("textbox", "Search Runs")).toHaveValue("");
  await expect(screen.getByRole("button", `Needs you (${titles.length})`)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const rows = screen.getByRole("navigation", "Open Runs").getByRole("link");
  await expect(rows).toHaveCount(titles.length);
  await expect(rows).toContainText(titles);
  await expectFlatSearch(screen);
  await app.screenshot("desktop-route-needs-you");
});

test("a route away from the New Run view keeps the draft in the Run list", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await openDesktopWindow({ app, screen, browser });
  await screen.getByLabel("Initial prompt", { exact: false }).fill("Demo · Draft kept by a route");
  const run = await findRun(app.baseUrl, nativeQuestionTitle);

  // Act
  await routeWindow(browser, { kind: "run", runId: run.id, blockId: null });

  // Assert
  await expect(browser).toHaveURL(`/runs/${run.id}`);
  await expect(screen.getByRole("link", /^Demo · Draft kept by a route\s*Draft$/)).toBeVisible();
});

test("a route while Studio has unsaved edits asks first, and Keep editing keeps them", async ({
  app,
  screen,
  browser,
}) => {
  // Arrange
  await openDesktopWindow({ app, screen, browser });
  await browser.keyboard.press(`${shortcutMod}+Shift+s`);
  await screen.getByRole("link", "Launch ready Flow", { exact: false }).tap();
  await screen.getByLabel("Flow name").fill("Launch ready Flow routed");
  const run = await findRun(app.baseUrl, nativeQuestionTitle);
  await routeWindow(browser, { kind: "run", runId: run.id, blockId: null });
  await expect(screen.getByRole("dialog", "Discard unsaved changes?")).toBeVisible();
  await expect
    .poll(() =>
      browser.evaluate(
        `getComputedStyle([...document.querySelectorAll('[role="dialog"]')].at(-1)).opacity`,
      ),
    )
    .toBe("1");
  await app.screenshot("desktop-route-studio-guard");

  // Act
  await screen.getByRole("button", "Keep editing", { exact: true }).tap();

  // Assert
  await expect(screen.getByLabel("Flow name")).toHaveValue("Launch ready Flow routed");
});

const crowdedTitle = "Demo · Ended · Approved without the required release notes link";
const crowdedProject = "Northwind customer onboarding and billing platform";

async function crowdedSettledRow(app: App, screen: Screen, browser: Browser, fixture: Fixture) {
  await browser.setViewport({ width: 1440, height: 1000 });
  const { id, project } = await findRun(app.baseUrl, crowdedTitle);
  await fixture.projects.rename({ id: project.id, title: crowdedProject });
  await fixture.scenarios.renumber({ id, number: 10018 });
  await app.open("/runs/new");
  await screen.getByRole("button", /^Settled \d+$/).tap();
  await expect(browser.locator(`#run-row-${id}`)).toContainText(crowdedProject);
  return {
    id,
    ending: browser.locator(`#run-row-${id} [data-step-label]`),
    badge: browser.locator(`#run-row-${id} [data-run-row-meta] [data-slot="status-badge"]`),
  };
}

function crowdedMetaFit(browser: Browser, id: string) {
  return browser.evaluate<{ line: number; number: number; project: number; height: number }>(
    `(() => {
      const meta = document.querySelector(${JSON.stringify(`#run-row-${id} [data-run-row-meta]`)});
      const child = (text) => [...meta.children].find((node) => node.textContent === text);
      const overflow = (node) => node.scrollWidth - node.clientWidth;
      return {
        line: overflow(meta),
        number: overflow(child("EASEL-10018")),
        project: overflow(child(${JSON.stringify(crowdedProject)})),
        height: meta.getBoundingClientRect().height,
      };
    })()`,
  );
}

async function expectCrowdedSettledRowAt(
  {
    app,
    screen,
    browser,
    fixture,
  }: { app: App; screen: Screen; browser: Browser; fixture: Fixture },
  width: number,
) {
  const { id, ending, badge } = await crowdedSettledRow(app, screen, browser, fixture);

  await browser.evaluate(
    `document.documentElement.style.setProperty('--factory-sidebar-width', '${width}px')`,
  );

  await expect(ending).toHaveText("Approved");
  await expect(badge).toHaveCount(0);
  const fit = await crowdedMetaFit(browser, id);
  expect(fit).toMatchObject({ line: 0, number: 0 });
  expect(fit.height).toBeLessThanOrEqual(18);
  await app.screenshot(`run-number-crowded-${width}`);
}

test("at the 224 px sidebar a crowded Settled row keeps its whole EASEL number on one line beside its strip label", async ({
  app,
  screen,
  browser,
  fixture,
}) => {
  await expectCrowdedSettledRowAt({ app, screen, browser, fixture }, 224);
});

test("at the 300 px sidebar a crowded Settled row keeps its whole EASEL number and shows its ending as the strip label", async ({
  app,
  screen,
  browser,
  fixture,
}) => {
  await expectCrowdedSettledRowAt({ app, screen, browser, fixture }, 300);
});

test("at the 224 px sidebar a Needs input row keeps its badge and whole Run number", async ({
  app,
  browser,
}) => {
  // Arrange
  const review = await findRun(app.baseUrl, "Demo · Waiting for your review");
  await browser.setViewport({ width: 720, height: 900 });
  await app.open("/runs/new");

  // Act
  await stripContainerWidth(browser, 224);

  // Assert
  const row = `#run-row-${review.id}`;
  await expect(browser.locator(`${row} [data-kind="needs-input"]`)).toBeVisible();
  const clipped = await browser.evaluate(
    `[...document.querySelectorAll('${row} [data-kind="needs-input"] > span, ${row} [data-run-row-meta] > .bg-accent')].map(node => node.scrollWidth - node.clientWidth)`,
  );
  expect(clipped).toEqual([0, 0]);
  await app.screenshot("sidebar-needs-input-224");
  await browser.emulateMedia({ colorScheme: "dark" });
  await app.screenshot("sidebar-needs-input-224-dark");
});

test("the Woke badge is neutral in the row and the preview", async ({ app, screen, browser }) => {
  // Arrange
  const title = "Demo · Woke · A question about keyboard shortcuts";
  const { row } = await prepareSidebarPreview({ app, screen, browser }, title);
  const id = (await findRun(app.baseUrl, title)).id;

  // Act
  await row.hover();

  // Assert
  const woke = '[data-slot="status-badge"][data-kind="neutral"]';
  await expect(browser.locator(`#run-row-${id} ${woke}`)).toHaveText("Woke");
  await expect(browser.locator(`[data-slot="tooltip-content"] ${woke}`)).toHaveText("Woke");
  await app.screenshot("sidebar-woke-preview");
});
