import { expect } from "e2e";
import { test } from "./support/test.ts";
import { openDesktopWindow, routeWindow } from "./support/sidebar.ts";
import { desktopBridgeOptions, desktopBridgeScript } from "./support/desktop-bridge.ts";
import { approvedBrowser, openRemoteBrowser } from "./support/remote-access.ts";

async function mcp(base: string | undefined, name: string, args: Record<string, unknown>) {
  const response = await fetch(new URL("/mcp", base), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const text = await response.text();
  const event = text.split("\n").find((line) => line.startsWith("data: "));
  const reply = JSON.parse(event ? event.slice(6) : text);
  if (reply.error || reply.result.isError) throw new Error(JSON.stringify(reply));
  return JSON.parse(reply.result.content[0].text);
}

test("a real MCP definition link opens the renamed Flow, not a same-name Flow, and preserves a dirty editor on cancel", async ({
  app,
  screen,
  browser,
}) => {
  const flow = await mcp(app.baseUrl, "factory_create_flow", { name: "Link journey review" });
  await mcp(app.baseUrl, "factory_create_flow", { name: "Link journey review" });
  await mcp(app.baseUrl, "factory_save_flow", {
    flowId: flow.id,
    expectedRevision: flow.revision,
    expectedProjectId: null,
    name: "Link journey renamed review",
    graph: flow.graph,
  });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: flow.link.url });
  await expect(screen.getByLabel("Flow name")).toHaveValue("Link journey renamed review");
  await expect(screen.getByText("Global", { exact: true }).first()).toBeVisible();
  await app.screenshot("definition-link-renamed-flow");

  await screen.getByLabel("Flow name").fill("Unsaved link journey review");
  const agent = await mcp(app.baseUrl, "factory_create_agent", {
    name: "Link journey agent",
    prompt: "Do not run.",
    execution: null,
    exits: [{ id: "done", name: "Done", description: "", messageRequired: false }],
  });
  await routeWindow(browser, { kind: "link", url: agent.link.url });
  await expect(screen.getByRole("dialog", "Discard unsaved changes?")).toBeVisible();
  await screen.getByRole("button", "Keep editing", { exact: true }).tap();
  await expect(screen.getByLabel("Flow name")).toHaveValue("Unsaved link journey review");
  await routeWindow(browser, { kind: "link", url: agent.link.url });
  await screen.getByRole("button", "Discard changes", { exact: true }).tap();
  await expect(screen.getByRole("textbox", "Name", { exact: true })).toHaveValue(
    "Link journey agent",
  );
  await app.screenshot("definition-link-agent");
});

async function expectLinkFailure(
  { app, screen, browser }: Parameters<typeof openDesktopWindow>[0],
  url: string,
  reason: string,
) {
  await routeWindow(browser, { kind: "link", url });
  const warning = screen.getByRole("status", "Link can't be opened");
  await expect(warning).toContainText("You're still on Link failure current Flow");
  await expect(warning).toContainText(reason);
  await expect(screen.getByLabel("Flow name")).toHaveValue("Kept unsaved changes");
  await expect(screen.getByRole("dialog", "Discard unsaved changes?")).toHaveCount(0);
  await app.screenshot("definition-link-unavailable");
  await screen.getByRole("button", "Dismiss link warning").tap();
  await expect(warning).toHaveCount(0);
}

function changedLinkContext(value: string, key: string, replacement: string) {
  const url = new URL(value);
  const fragment = new URL(`/${url.hash.slice(1)}`, "https://fragment.invalid");
  fragment.searchParams.set(key, replacement);
  url.hash = fragment.pathname.slice(1) + fragment.search;
  return url.href;
}

test("malformed, mismatched and removed definition links keep the dirty editor with a dismissible warning and no domain write", async ({
  app,
  screen,
  browser,
}) => {
  const flow = await mcp(app.baseUrl, "factory_create_flow", { name: "Link failure current Flow" });
  const missing = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Link failure removed Flow",
  });
  await mcp(app.baseUrl, "factory_remove_flow", { flowId: missing.id });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: flow.link.url });
  await expect(screen.getByLabel("Flow name")).toHaveValue("Link failure current Flow");
  await screen.getByLabel("Flow name").fill("Kept unsaved changes");
  const wrongServer = changedLinkContext(flow.link.url, "serverId", "another-server");
  const wrongOwner = changedLinkContext(flow.link.url, "projectId", "another-project");
  const window = { app, screen, browser };
  await expectLinkFailure(window, "https://agenteasel.app/open#not-valid", "malformed");
  await expectLinkFailure(window, wrongServer, "different server");
  await expectLinkFailure(window, wrongOwner, "owning Project");
  await expectLinkFailure(window, missing.link.url, "definition is missing");
  const saved = await mcp(app.baseUrl, "factory_get_flow", { flowId: flow.id });
  expect(saved.revision).toBe(1);
  expect(saved.name).toBe("Link failure current Flow");
});

test("a link waits behind the unavailable connection gate and resumes automatically after reconnection", async ({
  app,
  screen,
  browser,
}) => {
  const flow = await mcp(app.baseUrl, "factory_create_flow", { name: "Link after connection" });
  await openRemoteBrowser(app);
  await approvedBrowser(app, screen);
  await expect(screen.getByRole("navigation", "Open Runs")).toBeVisible();
  await browser.addInitScript(desktopBridgeScript, desktopBridgeOptions("client"));
  await browser.route("**/api/protocol", (route) => route.abort());
  await app.open("/");
  await expect(screen.getByRole("heading", "AgentEasel server unreachable")).toBeVisible();
  await routeWindow(browser, { kind: "link", url: flow.link.url });
  await expect(screen.getByRole("heading", "AgentEasel server unreachable")).toBeVisible();
  await browser.unroute("**/api/protocol");
  await expect(screen.getByLabel("Flow name")).toHaveValue("Link after connection");
  await app.screenshot("definition-link-after-connection");
});

test("a connection recheck during link resolution retains the navigation intent", async ({
  app,
  screen,
  browser,
}) => {
  const flow = await mcp(app.baseUrl, "factory_create_flow", { name: "Link after access recheck" });
  await openDesktopWindow({ app, screen, browser });
  const path = `**/api/flows/${flow.id}`;
  await browser.route(path, async (route) => {
    await route.fulfill({
      status: 401,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ok: false,
        error: { code: "unauthorized", message: "Recheck access.", issues: [] },
      }),
    });
    await browser.unroute(path);
  });
  await routeWindow(browser, { kind: "link", url: flow.link.url });
  await expect(screen.getByLabel("Flow name")).toHaveValue("Link after access recheck");
});

test("an unopenable definition link explains the failure even when the current Run is missing", async ({
  app,
  screen,
  browser,
}) => {
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "run", runId: "removed-run", blockId: null });
  await expect(screen.getByText("This Run does not exist.")).toBeVisible();
  await routeWindow(browser, { kind: "link", url: "https://agenteasel.app/open#not-valid" });
  await expect(screen.getByRole("status", "Link can't be opened")).toBeVisible();
  await expect(screen.getByText("This Run does not exist.")).toBeVisible();
});
