import { expect, type Screen } from "e2e";
import type { Browser } from "@e2e-dev/web";
import { test } from "./support/test.ts";
import { prepareScenario } from "./support/scenarios.ts";
import { readHistoryRun, readInvocationHistory } from "./support/run-history.ts";
import { openDesktopWindow, routeWindow } from "./support/sidebar.ts";
import {
  mcp,
  changedLinkContext,
  runDomainState,
  recheckLinkRead,
  rememberCanvasView,
} from "./support/navigation-links.ts";
import { fixtureHandles } from "./support/fixture/handle.ts";
import { parseDefinitionLink } from "../packages/contracts/src/index.ts";

async function nestedInspection(
  app: { baseUrl: string | undefined },
  id: string,
  placement: string,
  number: number,
) {
  const history = await readInvocationHistory(app.baseUrl, id, placement);
  const old = history.invocations.find((item) => item.number === number)!;
  const childHistory = await readInvocationHistory(app.baseUrl, id, old.blocks[0]!.blockId);
  const child = childHistory.invocations[0]!;
  const block = child.blocks[0]!;
  const worker = await fixtureHandles(app).scenarios.workerReference({
    id,
    blockId: block.blockId,
    invocationId: child.id,
  });
  return {
    inspected: await mcp(app.baseUrl, "factory_get_block", { ...worker, full: true }),
    child,
    block,
  };
}

async function expectOlderReviewer(screen: Screen) {
  const inspector = screen.getByRole("complementary", "Run inspector");
  await expect(inspector.getByRole("heading", "Code reviewer", { exact: true })).toBeVisible();
  await expect(screen.getByRole("article", "Subflow Review panel", { exact: true })).toContainText(
    "Invocation 1",
  );
  return inspector;
}

async function expectRevealed(screen: Screen, block: ReturnType<Screen["getByRole"]>) {
  await expect(block).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => {
      const box = await block.boundingBox();
      const canvas = await screen.getByRole("region", "Execution canvas").boundingBox();
      return (
        !!box &&
        !!canvas &&
        box.x >= canvas.x &&
        box.y >= canvas.y &&
        box.x + box.width <= canvas.x + canvas.width &&
        box.y + box.height <= canvas.y + canvas.height
      );
    })
    .toBe(true);
}

async function panRunPastViewport(browser: Browser) {
  const layer = browser.locator('[aria-label="Execution canvas"] > div[style]');
  const unpanned = (await layer.getAttribute("style"))!;
  await browser.evaluate(() =>
    document
      .querySelector('[aria-label="Execution canvas"]')!
      .dispatchEvent(new WheelEvent("wheel", { deltaX: -5000, bubbles: true, cancelable: true })),
  );
  await expect(layer).not.toHaveAttribute("style", unpanned);
}

async function expectArrivalViewReleased(
  screen: Screen,
  browser: Browser,
  url: string,
  block: ReturnType<Screen["getByRole"]>,
) {
  const expectSettled = await rememberCanvasView(browser, "Execution canvas");
  await expectSettled();
  await browser.setViewport({ width: 1280, height: 1000 });
  await expectSettled();
  await routeWindow(browser, { kind: "link", url });
  await expectRevealed(screen, block);
  await panRunPastViewport(browser);
  const expectPanned = await rememberCanvasView(browser, "Execution canvas");
  await browser.setViewport({ width: 1600, height: 1000 });
  await expectPanned();
  await screen.getByRole("button", "Toggle inspector").tap();
  await expectPanned();
  await screen.getByRole("button", "Toggle inspector").tap();
  await expectPanned();
  await routeWindow(browser, { kind: "link", url });
  await expectRevealed(screen, block);
  await block.tap();
  await panRunPastViewport(browser);
  const expectSelected = await rememberCanvasView(browser, "Execution canvas");
  await browser.setViewport({ width: 1440, height: 1100 });
  await expectSelected();
  await routeWindow(browser, { kind: "link", url });
  await expectRevealed(screen, block);
}

async function expectInvocationMismatch(screen: Screen, browser: Browser, url: string) {
  await routeWindow(browser, { kind: "link", url });
  await expect(screen.getByRole("status", "Link can't be opened")).toContainText(
    "different invocation",
  );
  await expect(screen.getByRole("dialog", "Discard unsaved changes?")).toHaveCount(0);
  await expect(screen.getByLabel("Flow name")).toHaveValue("Kept historical link draft");
  await screen.getByRole("button", "Dismiss link warning").tap();
}

test("MCP historical Block links select the exact older nested invocation and reopen its frozen inspector", async ({
  app,
  screen,
  browser,
}) => {
  const { id } = await prepareScenario(app, "subflow-serial");
  const before = await readHistoryRun(app.baseUrl, id);
  const { inspected, child, block } = await nestedInspection(app, id, "panel", 1);
  expect(parseDefinitionLink(inspected.link.url)).toMatchObject({
    kind: "run-block",
    id,
    blockId: block.blockId,
    invocationId: child.id,
  });
  expect(inspected.link.label).toContain("Code reviewer · Invocation 1");
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: inspected.link.url });
  await expect(screen.getByRole("heading", before.title, { exact: true })).toBeVisible();
  const inspector = await expectOlderReviewer(screen);
  await expect(screen.getByRole("region", "Timeline", { exact: true })).toContainText(
    "Invocation 1",
  );
  await app.screenshot("historical-block-older-invocation");
  await screen.getByRole("button", "Fit Flow", { exact: true }).tap();
  await screen.getByRole("button", "Collapse Review panel", { exact: true }).tap();
  await screen.getByRole("button", "Toggle inspector", { exact: true }).tap();
  await panRunPastViewport(browser);
  await routeWindow(browser, { kind: "link", url: inspected.link.url });
  await expect(inspector.getByRole("heading", "Code reviewer", { exact: true })).toBeVisible();
  await expectRevealed(
    screen,
    browser
      .locator('[data-canvas-scope="/panel/checks"]')
      .getByRole("button", /^Agent Code reviewer,/),
  );
  expect(await browser.evaluate(() => localStorage.getItem("factory.runInspectorOpen"))).toBe(
    "false",
  );
  await expectArrivalViewReleased(
    screen,
    browser,
    inspected.link.url,
    browser
      .locator('[data-canvas-scope="/panel/checks"]')
      .getByRole("button", /^Agent Code reviewer,/),
  );
  expect((await readHistoryRun(app.baseUrl, id)).definitions).toEqual(before.definitions);
  await routeWindow(browser, {
    kind: "link",
    url: changedLinkContext(inspected.link.url, "blockId", "missing-block"),
  });
  await expect(screen.getByRole("heading", before.title, { exact: true })).toBeVisible();
  await expect(screen.getByRole("heading", "Overview", { exact: true })).toBeVisible();
  await expect(screen.getByRole("status", "Link can't be opened")).toContainText(
    "Showing the recorded Run instead",
  );
  await app.screenshot("historical-block-missing-parent-fallback");
  await screen.getByRole("button", "Dismiss link warning").tap();
  await expect(screen.getByRole("status", "Link can't be opened")).toHaveCount(0);
  const rootWorker = await fixtureHandles(app).scenarios.workerReference({ id, blockId: "notes" });
  const root = await mcp(app.baseUrl, "factory_get_block", { ...rootWorker, full: true });
  await routeWindow(browser, { kind: "link", url: root.link.url });
  await expect(inspector.getByRole("heading", "Release notes", { exact: true })).toBeVisible();
  await expectRevealed(screen, screen.getByRole("button", /^Agent Release notes,/));
  await app.screenshot("historical-block-root-selection");
  expect(runDomainState(await readHistoryRun(app.baseUrl, id))).toEqual(runDomainState(before));
});

test("historical Block links distinguish repeated placements and Runs after current Flow edits", async ({
  app,
  screen,
  browser,
}) => {
  const { id } = await prepareScenario(app, "run-link-placements");
  const first = await nestedInspection(app, id, "panel", 1);
  const second = await nestedInspection(app, id, "panel-other", 1);
  expect(first.inspected.link.label).not.toBe(second.inspected.link.label);
  expect(first.inspected.link.label).toContain("Review panel");
  expect(second.inspected.link.label).toContain("Other review panel");
  const current = await nestedInspection(app, id, "panel", 2);
  const { id: otherId } = await fixtureHandles(app).scenarios.repeatRun({ id });
  const other = await nestedInspection(app, otherId, "panel-other", 1);
  const before = await readHistoryRun(app.baseUrl, id);
  const otherBefore = await readHistoryRun(app.baseUrl, otherId);
  expect(otherBefore.flowId).toBe(before.flowId);
  const frozen = before.definitions.subflows!.find((flow) => flow.id === first.child.flowId)!;
  const saved = await mcp(app.baseUrl, "factory_get_flow", { flowId: frozen.id });
  await mcp(app.baseUrl, "factory_save_flow", {
    flowId: saved.id,
    expectedRevision: saved.revision,
    expectedProjectId: saved.projectId,
    name: "Current Flow changed after Start",
    graph: {
      ...saved.graph,
      blocks: saved.graph.blocks.map((block: { id: string }) => ({
        ...block,
        name: "Current replacement reviewer",
        position: { x: 9000, y: 9000 },
      })),
    },
  });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: first.inspected.link.url });
  const inspector = await expectOlderReviewer(screen);
  await routeWindow(browser, { kind: "link", url: current.inspected.link.url });
  await expect(screen.getByRole("article", "Subflow Review panel", { exact: true })).toContainText(
    "Invocation 2",
  );
  await routeWindow(browser, { kind: "link", url: second.inspected.link.url });
  await expect(inspector.getByRole("heading", "Code reviewer", { exact: true })).toBeVisible();
  const selected = screen.getByRole("article", "Subflow Other review panel", { exact: true });
  await expect(selected).toContainText("Invocation 1");
  await expectRevealed(
    screen,
    browser
      .locator('[data-canvas-scope="/panel-other/checks"]')
      .getByRole("button", /^Agent Code reviewer,/),
  );
  await app.screenshot("historical-block-repeated-placement-revealed");
  await routeWindow(browser, { kind: "link", url: other.inspected.link.url });
  await expect(browser).toHaveURL(`/runs/${otherId}`);
  await expect(
    screen.getByText(`EASEL-${otherBefore.number}`, { exact: true }).last(),
  ).toBeVisible();
  await routeWindow(browser, { kind: "link", url: first.inspected.link.url });
  await expect(browser).toHaveURL(`/runs/${id}`);
  await expect(screen.getByText(`EASEL-${before.number}`, { exact: true }).last()).toBeVisible();
  await expect(inspector.getByRole("heading", "Code reviewer", { exact: true })).toBeVisible();
  await app.screenshot("historical-block-frozen-after-current-edit");
  expect(runDomainState(await readHistoryRun(app.baseUrl, id))).toEqual(runDomainState(before));
  expect(runDomainState(await readHistoryRun(app.baseUrl, otherId))).toEqual(
    runDomainState(otherBefore),
  );
});

test("historical Block links respect dirty drafts, invocation mismatches, and the connection gate", async ({
  app,
  screen,
  browser,
}) => {
  const { id } = await prepareScenario(app, "subflow-serial");
  const { inspected } = await nestedInspection(app, id, "panel", 1);
  const current = await nestedInspection(app, id, "panel", 2);
  const flow = await mcp(app.baseUrl, "factory_create_flow", { name: "Historical link draft" });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: flow.link.url });
  await screen.getByLabel("Flow name").fill("Kept historical link draft");
  await routeWindow(browser, { kind: "link", url: inspected.link.url });
  await expect(screen.getByRole("dialog", "Discard unsaved changes?")).toBeVisible();
  await screen.getByRole("button", "Keep editing", { exact: true }).tap();
  await expect(screen.getByLabel("Flow name")).toHaveValue("Kept historical link draft");
  await expectInvocationMismatch(
    screen,
    browser,
    changedLinkContext(current.inspected.link.url, "invocationId", ""),
  );
  await expectInvocationMismatch(
    screen,
    browser,
    changedLinkContext(inspected.link.url, "invocationId", ""),
  );
  await expectInvocationMismatch(
    screen,
    browser,
    changedLinkContext(inspected.link.url, "invocationId", current.child.id),
  );
  await recheckLinkRead(browser, `**/api/runs/${id}/invocations/*`);
  await routeWindow(browser, { kind: "link", url: inspected.link.url });
  await screen.getByRole("button", "Discard changes", { exact: true }).tap();
  await expect(
    screen
      .getByRole("complementary", "Run inspector")
      .getByRole("heading", "Code reviewer", { exact: true }),
  ).toBeVisible();
});

test("a root-only Run Block link restores selection and reveal after the inspector closes", async ({
  app,
  screen,
  browser,
}) => {
  const { id } = await prepareScenario(app, "report-release");
  const before = await readHistoryRun(app.baseUrl, id);
  const worker = await fixtureHandles(app).scenarios.workerReference({ id, blockId: "worker" });
  const read = await mcp(app.baseUrl, "factory_get_block", { ...worker, full: true });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: read.link.url });
  const inspector = screen.getByRole("complementary", "Run inspector");
  await expect(inspector.getByRole("heading", "Implement change", { exact: true })).toBeVisible();
  await screen.getByRole("button", "Toggle inspector").tap();
  await screen.getByRole("button", "Fit Flow", { exact: true }).tap();
  await panRunPastViewport(browser);
  await routeWindow(browser, { kind: "link", url: read.link.url });
  await expect(inspector.getByRole("heading", "Implement change", { exact: true })).toBeVisible();
  await expectRevealed(screen, screen.getByRole("button", /^Agent Implement change,/));
  expect(await browser.evaluate(() => localStorage.getItem("factory.runInspectorOpen"))).toBe(
    "false",
  );
  await expectArrivalViewReleased(
    screen,
    browser,
    read.link.url,
    screen.getByRole("button", /^Agent Implement change,/),
  );
  expect(await browser.evaluate(() => localStorage.getItem("factory.runInspectorOpen"))).toBe(
    "true",
  );
  await app.screenshot("historical-block-root-reopened");
  expect(runDomainState(await readHistoryRun(app.baseUrl, id))).toEqual(runDomainState(before));
});
