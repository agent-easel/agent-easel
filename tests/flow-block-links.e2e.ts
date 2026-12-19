import { expect } from "e2e";
import { test } from "./support/test.ts";
import { openDesktopWindow, routeWindow } from "./support/sidebar.ts";
import { changedLinkContext, mcp, rememberCanvasView } from "./support/navigation-links.ts";
import type { Browser } from "@e2e-dev/web";

async function flowBlockBoxes(browser: Browser, selector: string) {
  return browser.evaluate((selector) => {
    const rectangle = (element: Element | null) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
      };
    };
    return {
      canvas: rectangle(document.querySelector('[aria-label="Flow canvas"]')),
      block: rectangle(document.querySelector(selector)),
    };
  }, selector);
}

async function expectRevealed(browser: Browser, selector: string) {
  await expect
    .poll(async () => {
      const { canvas, block } = await flowBlockBoxes(browser, selector);
      return (
        !!canvas &&
        !!block &&
        block.width > 0 &&
        block.left >= canvas.left &&
        block.right <= canvas.right &&
        block.top >= canvas.top &&
        block.bottom <= canvas.bottom
      );
    })
    .toBe(true);
}

async function expectDraftRetained(
  { screen, browser }: Parameters<typeof openDesktopWindow>[0],
  url: string,
  reason: string,
) {
  await routeWindow(browser, { kind: "link", url });
  await expect(screen.getByRole("status", "Link can't be opened")).toContainText(reason);
  await expect(screen.getByLabel("Flow name")).toHaveValue("Unsaved work");
  await expect(screen.getByRole("dialog", "Discard unsaved changes?")).toHaveCount(0);
  await screen.getByRole("button", "Dismiss link warning").tap();
}

async function panPastBlock(browser: Browser, selector: string) {
  await browser.evaluate(() => {
    document
      .querySelector('[aria-label="Flow canvas"]')!
      .dispatchEvent(new WheelEvent("wheel", { deltaX: -5000, bubbles: true, cancelable: true }));
    return null;
  });
  await expect
    .poll(async () => {
      const { canvas, block } = await flowBlockBoxes(browser, selector);
      return !!canvas && (!block || block.left > canvas.right);
    })
    .toBe(true);
}

async function viewportLink(base: string | undefined, nested: boolean) {
  const leaf = await mcp(base, "factory_create_flow", {
    name: "Viewport inspection",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
      blocks: [
        { id: "linked", name: "Linked review", kind: "human", position: { x: 400, y: 0 } },
        { id: "sibling", name: "Sibling review", kind: "human", position: { x: 400, y: 250 } },
      ],
      connections: [],
    },
  });
  const parent = nested
    ? await mcp(base, "factory_create_flow", {
        name: "Viewport parent",
        graph: {
          flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["panel"] },
          blocks: [
            {
              id: "panel",
              name: "Panel",
              kind: "subflow",
              flowId: leaf.id,
              position: { x: 400, y: 0 },
            },
          ],
          connections: [],
        },
      })
    : leaf;
  const read = await mcp(base, "factory_get_flow", {
    flowId: parent.id,
    placementPath: nested ? ["panel"] : [],
  });
  return {
    link: read.blockInspection.blocks[0].link,
    scope: nested ? '[data-canvas-scope="/panel"] ' : "",
  };
}

for (const nested of [false, true]) {
  test(`a ${nested ? "nested" : "root"} Studio link does not replay after manual pan or selection and resize`, async ({
    app,
    screen,
    browser,
  }) => {
    const { link, scope } = await viewportLink(app.baseUrl, nested);
    await openDesktopWindow({ app, screen, browser });
    await routeWindow(browser, { kind: "link", url: link.url });
    await expectRevealed(browser, `${scope}article[data-block-id="linked"]`);
    const expectSettled = await rememberCanvasView(browser, "Flow canvas");
    await expectSettled();
    await browser.setViewport({ width: 1280, height: 1000 });
    await expectSettled();
    await routeWindow(browser, { kind: "link", url: link.url });
    await expectRevealed(browser, `${scope}article[data-block-id="linked"]`);
    await panPastBlock(browser, `${scope}article[data-block-id="linked"]`);
    const expectPanned = await rememberCanvasView(browser, "Flow canvas");
    await browser.setViewport({ width: 1600, height: 1000 });
    await expectPanned();
    await routeWindow(browser, { kind: "link", url: link.url });
    await expectRevealed(browser, `${scope}article[data-block-id="linked"]`);
    await browser.locator(`${scope}button[aria-label="Human step Sibling review"]`).tap();
    await expect(screen.getByLabel("Name", { exact: true })).toHaveValue("Sibling review");
    await panPastBlock(browser, `${scope}article[data-block-id="sibling"]`);
    const expectSelected = await rememberCanvasView(browser, "Flow canvas");
    await browser.setViewport({ width: 1440, height: 1100 });
    await expectSelected();
    await routeWindow(browser, { kind: "link", url: link.url });
    await expectRevealed(browser, `${scope}article[data-block-id="linked"]`);
  });
}

for (const [direction, position] of [
  ["left", { x: 9000, y: 0 }],
  ["above", { x: 0, y: 9000 }],
] as const) {
  test(`a linked Block stays visible with a distant successor ${direction}`, async ({
    app,
    screen,
    browser,
  }) => {
    const flow = await mcp(app.baseUrl, "factory_create_flow", {
      name: `Distant successor ${direction}`,
      graph: {
        flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
        blocks: [
          { id: "target", name: "Linked review", kind: "human", position },
          {
            id: "next",
            name: "Distant successor",
            kind: "wait",
            duration: null,
            position: { x: 400, y: 0 },
          },
        ],
        connections: [{ sourceBlockId: "target", exitId: "approve", targetBlockId: "next" }],
      },
    });
    const read = await mcp(app.baseUrl, "factory_get_flow", { flowId: flow.id, placementPath: [] });
    const link = read.blockInspection.blocks[0].link;
    await openDesktopWindow({ app, screen, browser });
    await routeWindow(browser, { kind: "link", url: link.url });
    await expect(screen.getByLabel("Name", { exact: true })).toHaveValue("Linked review");
    await expectRevealed(browser, 'article[data-block-id="target"]');
    await panPastBlock(browser, 'article[data-block-id="target"]');
    await routeWindow(browser, { kind: "link", url: link.url });
    await expectRevealed(browser, 'article[data-block-id="target"]');
  });
}

test("a saved Block named flow-input opens its own inspector and retains a Unicode-joiner name", async ({
  app,
  screen,
  browser,
}) => {
  const flow = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Stored Block identities",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
      blocks: [
        { id: "flow-input", name: "Family 👩‍👩‍👧‍👦 review", kind: "human", position: { x: 9000, y: 0 } },
        { id: "newline", name: "Review\nchanges", kind: "human", position: { x: 9000, y: 250 } },
      ],
      connections: [],
    },
  });
  const read = await mcp(app.baseUrl, "factory_get_flow", { flowId: flow.id, placementPath: [] });
  expect(read.blockInspection.blocks[0].link).toBeDefined();
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: read.blockInspection.blocks[0].link.url });
  await expect(screen.getByLabel("Name", { exact: true })).toHaveValue("Family 👩‍👩‍👧‍👦 review");
  await expect(screen.getByRole("button", "Human step Family 👩‍👩‍👧‍👦 review")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectRevealed(browser, 'article[data-block-id="flow-input"]');
  await routeWindow(browser, { kind: "link", url: read.blockInspection.blocks[1].link.url });
  await expect(screen.getByRole("button", "Human step Review changes")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectRevealed(browser, 'article[data-block-id="newline"]');
  expect(
    (await mcp(app.baseUrl, "factory_get_flow", { flowId: flow.id })).graph.blocks[1].name,
  ).toBe("Review\nchanges");
});

test("MCP Flow Block link selects and reveals an off-screen Block, restores focus on repeat, and falls back when removed", async ({
  app,
  screen,
  browser,
}) => {
  const flow = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Block link parent",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["near"] },
      blocks: [
        { id: "near", name: "Near step", kind: "wait", duration: null, position: { x: 400, y: 0 } },
        { id: "far", name: "Security review", kind: "human", position: { x: 9000, y: 0 } },
      ],
      connections: [],
    },
  });
  const inspected = await mcp(app.baseUrl, "factory_get_flow", {
    flowId: flow.id,
    placementPath: [],
  });
  const link = inspected.blockInspection.blocks.find(
    (block: { id: string }) => block.id === "far",
  ).link;
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: flow.link.url });
  await expect(screen.getByLabel("Flow name")).toHaveValue("Block link parent");
  await expect(browser.locator('article[data-block-id="far"]')).toHaveCount(0);
  await routeWindow(browser, { kind: "link", url: link.url });
  await expect(screen.getByRole("complementary", "Block settings")).toBeVisible();
  await expect(screen.getByLabel("Name", { exact: true })).toHaveValue("Security review");
  const selected = browser.locator('article[data-block-id="far"]');
  await expect(selected).toBeVisible();
  await expectRevealed(browser, 'article[data-block-id="far"]');
  await expect(screen.getByRole("button", "Human step Security review")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await app.screenshot("flow-block-link-selected");
  await panPastBlock(browser, 'article[data-block-id="far"]');
  await routeWindow(browser, { kind: "link", url: link.url });
  await expectRevealed(browser, 'article[data-block-id="far"]');
  await screen.getByRole("button", "Close block settings").tap();
  await routeWindow(browser, { kind: "link", url: link.url });
  await expect(screen.getByLabel("Name", { exact: true })).toHaveValue("Security review");
  await screen.getByRole("button", "Back to Runs", { exact: true }).tap();
  await routeWindow(browser, { kind: "link", url: link.url });
  await expect(screen.getByLabel("Name", { exact: true })).toHaveValue("Security review");
  await expectRevealed(browser, 'article[data-block-id="far"]');
  const saved = await mcp(app.baseUrl, "factory_get_flow", { flowId: flow.id });
  expect(saved.graph).toEqual(flow.graph);
  expect(saved.revision).toBe(flow.revision);
  await mcp(app.baseUrl, "factory_save_flow", {
    flowId: flow.id,
    expectedRevision: saved.revision,
    expectedProjectId: null,
    name: "Block link parent renamed",
    graph: {
      ...saved.graph,
      blocks: saved.graph.blocks.filter((block: { id: string }) => block.id !== "far"),
    },
  });
  await routeWindow(browser, { kind: "link", url: link.url });
  await expect(screen.getByLabel("Flow name")).toHaveValue("Block link parent renamed");
  await expect(screen.getByRole("status", "Block missing from Flow")).toContainText(
    "Security review",
  );
  await expect(screen.getByRole("complementary", "Block settings")).toHaveCount(0);
  await expectRevealed(browser, 'article[data-block-id="near"]');
  await app.screenshot("flow-block-link-missing-fallback");
  await screen.getByRole("button", "Dismiss link warning").tap();
  await expect(screen.getByRole("status", "Block missing from Flow")).toHaveCount(0);
});

test("Flow Block links retain server and owner guards and do not discard a dirty editor when cancelled", async ({
  app,
  screen,
  browser,
}) => {
  const current = await mcp(app.baseUrl, "factory_create_flow", { name: "Kept editor" });
  const target = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Guarded Block parent",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
      blocks: [{ id: "target", name: "Review", kind: "human", position: { x: 400, y: 0 } }],
      connections: [],
    },
  });
  const inspected = await mcp(app.baseUrl, "factory_get_flow", {
    flowId: target.id,
    placementPath: [],
  });
  const link = inspected.blockInspection.blocks[0].link;
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: current.link.url });
  await screen.getByLabel("Flow name").fill("Unsaved work");
  const window = { app, screen, browser };
  await expectDraftRetained(
    window,
    changedLinkContext(link.url, "serverId", "other-server"),
    "different server",
  );
  await expectDraftRetained(
    window,
    changedLinkContext(link.url, "projectId", "other-project"),
    "owning Project",
  );
  await expectDraftRetained(
    window,
    changedLinkContext(link.url, "placementPath", "{}"),
    "malformed",
  );
  await routeWindow(browser, { kind: "link", url: link.url });
  await expect(screen.getByRole("dialog", "Discard unsaved changes?")).toBeVisible();
  await screen.getByRole("button", "Keep editing", { exact: true }).tap();
  await expect(screen.getByLabel("Flow name")).toHaveValue("Unsaved work");
  await expect(screen.getByRole("complementary", "Block settings")).toHaveCount(0);
  const saved = await mcp(app.baseUrl, "factory_get_flow", { flowId: current.id });
  expect(saved.revision).toBe(current.revision);
  expect(saved.name).toBe("Kept editor");
});

test("MCP nested Flow Block inspection selects the exact repeated placement without changing either saved graph", async ({
  app,
  screen,
  browser,
}) => {
  const child = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Repeated review",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
      blocks: [
        { id: "review", name: "Security review", kind: "human", position: { x: 9000, y: 0 } },
      ],
      connections: [],
    },
  });
  const root = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Repeated parent",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["first"] },
      blocks: [
        {
          id: "first",
          name: "First review",
          kind: "subflow",
          flowId: child.id,
          position: { x: 400, y: 0 },
        },
        {
          id: "/second/placement",
          name: "Second review",
          kind: "subflow",
          flowId: child.id,
          position: { x: 400, y: 2000 },
        },
      ],
      connections: [],
    },
  });
  const inspected = await mcp(app.baseUrl, "factory_get_flow", {
    flowId: root.id,
    placementPath: ["/second/placement"],
  });
  const link = inspected.blockInspection.blocks[0].link;
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: link.url });
  await expect(screen.getByLabel("Flow name")).toHaveValue("Repeated parent");
  await expect(screen.getByRole("complementary", "Block settings")).toBeVisible();
  await expect(screen.getByLabel("Name", { exact: true })).toHaveValue("Security review");
  await expect(screen.getByText("Second review / Repeated review", { exact: true })).toBeVisible();
  const selected = browser.locator(
    '[data-canvas-scope="/%2Fsecond%2Fplacement"] button[aria-pressed="true"]',
  );
  await expect(selected).toHaveAccessibleName("Human step Security review");
  await expectRevealed(
    browser,
    '[data-canvas-scope="/%2Fsecond%2Fplacement"] article[data-block-id="review"]',
  );
  await selected.tap();
  await expect(selected).toHaveAccessibleName("Human step Security review");
  await panPastBlock(
    browser,
    '[data-canvas-scope="/%2Fsecond%2Fplacement"] article[data-block-id="review"]',
  );
  await routeWindow(browser, { kind: "link", url: link.url });
  await expectRevealed(
    browser,
    '[data-canvas-scope="/%2Fsecond%2Fplacement"] article[data-block-id="review"]',
  );
  await app.screenshot("flow-block-link-exact-nested-placement");
  await screen.getByRole("button", "Close block settings").tap();
  await routeWindow(browser, { kind: "link", url: link.url });
  await expect(selected).toHaveAccessibleName("Human step Security review");
  const savedRoot = await mcp(app.baseUrl, "factory_get_flow", { flowId: root.id });
  const savedChild = await mcp(app.baseUrl, "factory_get_flow", { flowId: child.id });
  expect(savedRoot.graph).toEqual(root.graph);
  expect(savedRoot.revision).toBe(root.revision);
  expect(savedChild.graph).toEqual(child.graph);
  expect(savedChild.revision).toBe(child.revision);
  const replacement = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Unrelated same-ID Block",
    graph: child.graph,
  });
  await mcp(app.baseUrl, "factory_save_flow", {
    flowId: root.id,
    expectedRevision: root.revision,
    expectedProjectId: null,
    name: root.name,
    graph: {
      ...root.graph,
      blocks: [root.graph.blocks[0], { ...root.graph.blocks[1], flowId: replacement.id }],
    },
  });
  await routeWindow(browser, { kind: "link", url: link.url });
  await expect(screen.getByRole("status", "Block missing from Flow")).toContainText(
    "Security review",
  );
  await expect(screen.getByRole("complementary", "Block settings")).toHaveCount(0);
  await expect(screen.getByLabel("Flow name")).toHaveValue("Repeated parent");
  await app.screenshot("flow-block-link-repointed-fallback");
});

test("nested Studio inspection can expand a collapsed Subflow and restores ordinary previews on leaving", async ({
  app,
  screen,
  browser,
}) => {
  const leaf = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Leaf",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
      blocks: [{ id: "leaf", name: "Leaf task", kind: "human", position: { x: 400, y: 0 } }],
      connections: [],
    },
  });
  const middle = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Middle",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
      blocks: [
        { id: "anchor", name: "Middle task", kind: "human", position: { x: 400, y: 0 } },
        {
          id: "inner",
          name: "Inner",
          kind: "subflow",
          flowId: leaf.id,
          position: { x: 800, y: 300 },
        },
      ],
      connections: [],
    },
  });
  const root = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Collapse parent",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["outer"] },
      blocks: [
        {
          id: "outer",
          name: "Outer",
          kind: "subflow",
          flowId: middle.id,
          position: { x: 400, y: 0 },
        },
      ],
      connections: [],
    },
  });
  const read = await mcp(app.baseUrl, "factory_get_flow", {
    flowId: root.id,
    placementPath: ["outer"],
  });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: read.blockInspection.blocks[0].link.url });
  await screen.getByRole("button", "Fit Flow", { exact: true }).tap();
  await screen.getByRole("button", "Collapse Inner", { exact: true }).tap();
  await expect(screen.getByRole("button", "Expand Inner", { exact: true })).toBeVisible();
  await screen.getByRole("button", "Expand Inner", { exact: true }).tap();
  await expect(screen.getByText("Leaf task", { exact: true })).toBeVisible();
  await screen.getByRole("button", "Collapse Inner", { exact: true }).tap();
  await screen.getByRole("button", "Close block settings").tap();
  await expect(screen.getByText("Leaf task", { exact: true })).toBeVisible();
  expect((await mcp(app.baseUrl, "factory_get_flow", { flowId: root.id })).graph).toEqual(
    root.graph,
  );
  const deep = await mcp(app.baseUrl, "factory_get_flow", {
    flowId: root.id,
    placementPath: ["outer", "inner"],
  });
  const substitute = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Substituted middle",
    graph: middle.graph,
  });
  await mcp(app.baseUrl, "factory_save_flow", {
    flowId: root.id,
    expectedRevision: root.revision,
    expectedProjectId: null,
    name: root.name,
    graph: { ...root.graph, blocks: [{ ...root.graph.blocks[0], flowId: substitute.id }] },
  });
  await routeWindow(browser, { kind: "link", url: deep.blockInspection.blocks[0].link.url });
  await expect(screen.getByRole("status", "Block missing from Flow")).toContainText("Leaf task");
  await expect(screen.getByRole("complementary", "Block settings")).toHaveCount(0);
});

test("nested preview hit testing cannot connect parent wires to same-ID child Blocks or endings", async ({
  app,
  screen,
  browser,
}) => {
  const finish = {
    position: { x: 1000, y: 0 },
    endings: [{ id: "done", name: "Done", description: "", output: "none", outputDescription: "" }],
  };
  const child = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Child targets",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["shared"] },
      blocks: [
        {
          id: "shared",
          name: "Child target",
          kind: "wait",
          duration: null,
          position: { x: 400, y: 0 },
        },
      ],
      finish,
      connections: [],
    },
  });
  const root = await mcp(app.baseUrl, "factory_create_flow", {
    name: "Parent wire scope",
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["source"] },
      blocks: [
        {
          id: "source",
          name: "Parent source",
          kind: "wait",
          duration: null,
          position: { x: 400, y: 0 },
        },
        {
          id: "shared",
          name: "Parent target",
          kind: "wait",
          duration: null,
          position: { x: 400, y: 500 },
        },
        {
          id: "panel",
          name: "Panel",
          kind: "subflow",
          flowId: child.id,
          position: { x: 900, y: 500 },
        },
      ],
      finish: { ...finish, position: { x: 2400, y: 0 } },
      connections: [],
    },
  });
  const inspected = await mcp(app.baseUrl, "factory_get_flow", {
    flowId: root.id,
    placementPath: ["panel"],
  });
  await openDesktopWindow({ app, screen, browser });
  await routeWindow(browser, { kind: "link", url: inspected.blockInspection.blocks[0].link.url });
  await screen.getByRole("button", "Fit Flow", { exact: true }).tap();
  const source = screen.getByRole("button", "Connect output of Parent source", { exact: true });
  await source.dragTo(
    browser.locator('[data-canvas-scope="/panel"] article[data-block-id="shared"]'),
  );
  await expect(screen.getByRole("button", "Save", { exact: true })).toBeDisabled();
  await source.dragTo(browser.locator('[data-canvas-scope="/panel"] [data-ending-id="done"]'));
  await expect(screen.getByRole("button", "Save", { exact: true })).toBeDisabled();
  await source.dragTo(screen.getByRole("article", "Block Parent target"));
  await expect(screen.getByRole("button", "Save", { exact: true })).toBeEnabled();
  await screen.getByRole("button", "Save", { exact: true }).tap();
  const saved = await mcp(app.baseUrl, "factory_get_flow", { flowId: root.id });
  expect(saved.graph.connections).toEqual([
    { sourceBlockId: "source", exitId: "output", targetBlockId: "shared" },
  ]);
  expect((await mcp(app.baseUrl, "factory_get_flow", { flowId: child.id })).graph).toEqual(
    child.graph,
  );
});
