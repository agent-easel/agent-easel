import { expect } from "e2e";
import { test } from "./support/test.ts";
import { openDesktopWindow, routeWindow } from "./support/sidebar.ts";
import { findRun, readHistoryRun } from "./support/run-history.ts";
import {
  changedLinkContext,
  mcp,
  recheckLinkRead,
  runDomainState,
} from "./support/navigation-links.ts";

async function comparisonRuns(base: string | undefined) {
  const first = await findRun(base, "Demo · Working · Improve the project picker");
  const second = await findRun(base, "Demo · Snoozed · Navigation research");
  const read = await mcp(base, "factory_read_run", { run: `EASEL-${first.number}` });
  const before = await readHistoryRun(base, first.id);
  return { first, second, read, before };
}

test("external Run arrivals open the inspector temporarily without changing its saved preference", async ({
  app,
  screen,
  browser,
}) => {
  const { first, second, read } = await comparisonRuns(app.baseUrl);
  await openDesktopWindow({ app, screen, browser });
  await browser.evaluate(() => {
    localStorage.setItem("factory.runInspectorOpen", "false");
    return null;
  });
  await browser.reload();
  await routeWindow(browser, { kind: "link", url: read.run.link.url });
  await expect(screen.getByRole("heading", first.title, { exact: true })).toBeVisible();
  await expect(screen.getByRole("complementary", "Run inspector")).toBeVisible();
  expect(await browser.evaluate(() => localStorage.getItem("factory.runInspectorOpen"))).toBe(
    "false",
  );
  await screen.getByRole("button", /^Snoozed \d+$/).tap();
  await screen.getByRole("link").filter({ hasText: second.title }).tap();
  await expect(screen.getByRole("heading", second.title, { exact: true })).toBeVisible();
  await expect(screen.getByRole("complementary", "Run inspector")).toHaveCount(0);
});

async function expectRunLinkFailure(
  { app, screen, browser }: Parameters<typeof openDesktopWindow>[0],
  url: string,
  reason: string,
) {
  await routeWindow(browser, { kind: "link", url });
  await expect(screen.getByLabel("Flow name")).toHaveValue("Kept Run link draft");
  await expect(screen.getByRole("dialog", "Discard unsaved changes?")).toHaveCount(0);
  const warning = screen.getByRole("status", "Link can't be opened");
  await expect(warning).toContainText(
    new RegExp(`You're still on Run failure current Flow[\\s\\S]*${reason}`),
  );
  await app.screenshot("run-link-failure");
  await screen.getByRole("button", "Dismiss link warning").tap();
  await expect(warning).toHaveCount(0);
}

test("real MCP Run links open their own visible execution, reopen the overview, and preserve a dirty editor on cancel", async ({
  app,
  screen,
  browser,
}) => {
  const { first, second, read, before } = await comparisonRuns(app.baseUrl);
  const listed = await mcp(app.baseUrl, "factory_list_runs", { query: "Navigation research" });
  const secondLink = listed.runs.find(
    (run: { number: number }) => run.number === second.number,
  ).link;
  const flow = await mcp(app.baseUrl, "factory_create_flow", { name: "Run link draft" });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: flow.link.url });
  await expect(screen.getByLabel("Flow name")).toHaveValue("Run link draft");
  await screen.getByLabel("Flow name").fill("Unsaved Run link draft");
  await routeWindow(browser, { kind: "link", url: read.run.link.url });
  await expect(screen.getByRole("dialog", "Discard unsaved changes?")).toBeVisible();
  await screen.getByRole("button", "Keep editing", { exact: true }).tap();
  await expect(screen.getByLabel("Flow name")).toHaveValue("Unsaved Run link draft");
  await routeWindow(browser, { kind: "link", url: read.run.link.url });
  await screen.getByRole("button", "Discard changes", { exact: true }).tap();
  await expect(screen.getByRole("heading", first.title, { exact: true })).toBeVisible();
  await expect(screen.getByRole("heading", "Overview", { exact: true })).toBeVisible();
  await app.screenshot("run-link-first-execution");
  await screen.getByRole("button", "Agent Implement change", { exact: false }).tap();
  await expect(screen.getByRole("heading", "Implement change", { exact: true })).toBeVisible();
  await routeWindow(browser, { kind: "link", url: read.run.link.url });
  await expect(screen.getByRole("heading", "Overview", { exact: true })).toBeVisible();
  await routeWindow(browser, { kind: "link", url: secondLink.url });
  await expect(screen.getByRole("heading", second.title, { exact: true })).toBeVisible();
  await routeWindow(browser, { kind: "link", url: read.run.link.url });
  await expect(screen.getByRole("heading", first.title, { exact: true })).toBeVisible();
  expect(runDomainState(await readHistoryRun(app.baseUrl, first.id))).toEqual(
    runDomainState(before),
  );
});

test("unavailable, malformed and mismatched Run links keep the dirty editor and cause no domain action", async ({
  app,
  screen,
  browser,
}) => {
  const run = await findRun(app.baseUrl, "Demo · Snoozed · Navigation research");
  const read = await mcp(app.baseUrl, "factory_read_run", { run: run.id });
  const before = await readHistoryRun(app.baseUrl, run.id);
  const flow = await mcp(app.baseUrl, "factory_create_flow", { name: "Run failure current Flow" });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: flow.link.url });
  await expect(screen.getByLabel("Flow name")).toHaveValue("Run failure current Flow");
  await screen.getByLabel("Flow name").fill("Kept Run link draft");
  const window = { app, screen, browser };
  await expectRunLinkFailure(
    window,
    "https://agenteasel.app/open#v1/run/new?serverId=s&projectId=p",
    "malformed",
  );
  await expectRunLinkFailure(
    window,
    changedLinkContext(read.run.link.url, "serverId", "another-server"),
    "different server",
  );
  await expectRunLinkFailure(
    window,
    changedLinkContext(read.run.link.url, "projectId", "another-project"),
    "owning Project",
  );
  await expectRunLinkFailure(
    window,
    read.run.link.url.replace(`/run/${run.id}?`, "/run/unavailable-run?"),
    "Run is missing",
  );
  await browser.route(`**/api/runs/${run.id}`, (route) =>
    route.fulfill({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ok: true, value: { ...before, id: "another-execution" } }),
    }),
  );
  await routeWindow(browser, { kind: "link", url: read.run.link.url });
  await expect(screen.getByRole("status", "Link can't be opened")).toContainText("identity");
  await expect(screen.getByLabel("Flow name")).toHaveValue("Kept Run link draft");
  await browser.unroute(`**/api/runs/${run.id}`);
  expect(runDomainState(await readHistoryRun(app.baseUrl, run.id))).toEqual(runDomainState(before));
  const saved = await mcp(app.baseUrl, "factory_get_flow", { flowId: flow.id });
  expect(saved.name).toBe("Run failure current Flow");
  expect(saved.revision).toBe(1);
});

test("an old MCP Run link opens the renamed archived execution despite a same-name Run and later Flow edits", async ({
  app,
  screen,
  browser,
}) => {
  const { first, second, read, before } = await comparisonRuns(app.baseUrl);
  const flow = await mcp(app.baseUrl, "factory_get_flow", { flowId: before.flowId });
  const updated = await mcp(app.baseUrl, "factory_save_flow", {
    flowId: flow.id,
    expectedRevision: flow.revision,
    expectedProjectId: flow.projectId,
    name: "Changed after the Run started",
    graph: flow.graph,
  });
  await Promise.all(
    [first, second].map((run) =>
      mcp(app.baseUrl, "factory_rename_run", { run: run.id, title: "Same renamed execution" }),
    ),
  );
  await mcp(app.baseUrl, "factory_archive_run", { run: first.id });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: read.run.link.url });
  await expect(
    screen.getByRole("heading", "Same renamed execution", { exact: true }),
  ).toBeVisible();
  await expect(browser).toHaveURL(`/runs/${first.id}`);
  await expect(screen.getByText(`EASEL-${first.number}`, { exact: true }).last()).toBeVisible();
  await expect(screen.getByRole("heading", "Overview", { exact: true })).toBeVisible();
  const after = await readHistoryRun(app.baseUrl, first.id);
  expect(after.lifecycle).toBe("archived");
  expect(after.definitions).toEqual(before.definitions);
  await app.screenshot("run-link-archived-execution");
  await mcp(app.baseUrl, "factory_save_flow", {
    flowId: flow.id,
    expectedRevision: updated.revision,
    expectedProjectId: flow.projectId,
    name: flow.name,
    graph: flow.graph,
  });
});

test("a Run link resumes after a connection recheck during resolution", async ({
  app,
  screen,
  browser,
}) => {
  const run = await findRun(app.baseUrl, "Demo · Working · Improve the project picker");
  const read = await mcp(app.baseUrl, "factory_read_run", { run: run.id });
  await openDesktopWindow({ app, screen, browser });
  await recheckLinkRead(browser, `**/api/runs/${run.id}`);
  await routeWindow(browser, { kind: "link", url: read.run.link.url });
  await expect(screen.getByRole("heading", run.title, { exact: true })).toBeVisible();
});
