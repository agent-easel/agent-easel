import { assert, expect, it } from "@effect/vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseProjectFaviconPath } from "@agent-easel/domain-validation";
import { faviconEscapeFixture, faviconProject, tinyPng } from "./support/project-favicons.ts";

it("a saved local project favicon returns bounded PNG bytes and MIME", async (context) => {
  // Arrange
  const { factory, project } = await faviconProject(context);

  // Act
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  assert(favicon.ok);
  expect(favicon.value.contentType).toBe("image/png");
  expect(Buffer.from(favicon.value.data)).toStrictEqual(tinyPng);
});

it("unsafe favicon paths from T3 Code are not persisted or served", async (context) => {
  // Arrange
  const { factory, project } = await faviconProject(context, { faviconPath: "../../etc/passwd" });
  const catalog = await factory.listProjects();

  // Act
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  assert(catalog.ok);
  expect(catalog.value.projects[0]?.faviconUrl).toBe(null);
  assert(!favicon.ok);
  expect(favicon.error.code).toBe("not_found");
});

it("a symlink favicon outside the repository root is rejected", async (context) => {
  // Arrange
  const { factory, project } = await faviconEscapeFixture(context);

  // Act
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  assert(!favicon.ok);
  expect(favicon.error.code).toBe("not_found");
});

it("repository files larger than the favicon limit are not served", async (context) => {
  // Arrange
  const { factory, project } = await faviconProject(context, {
    data: Buffer.alloc(2 * 1024 * 1024 + 1),
  });

  // Act
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  assert(!favicon.ok);
  expect(favicon.error.code).toBe("not_found");
});

const sampleSvg = Buffer.from(
  '<svg width="32" height="32" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><rect width="32" height="32" fill="#6366F1"/></svg>',
);

it.for([
  ["plain SVG", sampleSvg],
  [
    "SVG with a character reference in a fragment",
    Buffer.from('<svg><use href="&#35;mark"/></svg>'),
  ],
  [
    "SVG with XML prolog and comment",
    Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<!-- mark -->\n${sampleSvg.toString()}`),
  ],
  [
    "SVG with hyphenated data-online attribute",
    Buffer.from(
      '<svg width="32" height="32" data-online="true" xmlns="http://www.w3.org/2000/svg"><rect data-onhover="none" width="32" height="32" fill="#6366F1"/></svg>',
    ),
  ],
  [
    "SVG with comment and text containing online=",
    Buffer.from(
      '<!-- online=true --><svg width="32" height="32" xmlns="http://www.w3.org/2000/svg"><title>online=true</title><rect width="32" height="32" fill="#6366F1"/></svg>',
    ),
  ],
  [
    "SVG with CDATA containing literal <!--",
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><title><![CDATA[<!--]]></title><circle cx="8" cy="8" r="8"/></svg>',
    ),
  ],
  [
    "SVG with processing instruction containing literal <!--",
    Buffer.from(
      '<?label <!-- ?><svg xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="8" r="8"/></svg>',
    ),
  ],
] as const)(
  "a saved local %s project favicon returns bounded SVG bytes and MIME",
  async ([, data], context) => {
    // Arrange
    const { factory, project } = await faviconProject(context, {
      relativePath: "assets/mark.svg",
      data,
    });

    // Act
    const favicon = await factory.getProjectFavicon(project.id);

    // Assert
    assert(favicon.ok);
    expect(favicon.value.contentType).toBe("image/svg+xml");
    expect(Buffer.from(favicon.value.data)).toStrictEqual(data);
  },
);

it.for([
  ["script element", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
  ["inline event handler", '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'],
  [
    "foreignObject",
    '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>x</div></foreignObject></svg>',
  ],
  [
    "javascript href",
    '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)">x</a></svg>',
  ],
  [
    "DTD entity",
    '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg">&xxe;</svg>',
  ],
  ["unclosed XML comment", '<svg xmlns="http://www.w3.org/2000/svg"><!-- unclosed</svg>'],
  ["unfinished attribute after whitespace", `<svg${" ".repeat(64 * 1024)}"</svg>`],
  ["literal tab in a URI scheme", '<svg><a href="java\tscript:"/></svg>'],
  ["line breaks in a URI scheme", '<svg><a href="java\r\nscript:"/></svg>'],
  ["numeric colon in href", '<svg><a href="javascript&#58;"/></svg>'],
  [
    "normalized xlink reference",
    '<svg xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="vb&#x9;script:"/></svg>',
  ],
] as const)("an SVG favicon with %s is rejected", async ([, payload], context) => {
  // Arrange
  const { factory, project } = await faviconProject(context, {
    relativePath: "assets/unsafe.svg",
    data: Buffer.from(payload),
  });

  // Act
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  assert(!favicon.ok);
  expect(favicon.error.code).toBe("not_found");
});

it("an in-workspace absolute favicon path from T3 Code is normalized and served", async (context) => {
  // Arrange
  const { factory, project } = await faviconProject(context, {
    relativePath: "assets/icon.png",
    useAbsoluteFaviconPath: true,
  });

  // Act
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  assert(favicon.ok);
  expect(favicon.value.contentType).toBe("image/png");
  expect(Buffer.from(favicon.value.data)).toStrictEqual(tinyPng);
});

it("an absolute favicon path outside the workspace root is rejected", async (context) => {
  // Arrange
  const { factory, project } = await faviconProject(context, {
    faviconPath: "/etc/passwd",
  });
  const catalog = await factory.listProjects();

  // Act
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  assert(catalog.ok);
  expect(catalog.value.projects[0]?.faviconUrl).toBe(null);
  assert(!favicon.ok);
  expect(favicon.error.code).toBe("not_found");
});

it("a prefix-colliding sibling directory path is rejected at the parser and catalog boundary", async (context) => {
  // Arrange
  const siblingRelative = "assets/icon.png";
  const { factory, project, workspaceRoot } = await faviconProject(context, {
    faviconPath: (root) => join(`${root}-sibling`, siblingRelative),
  });
  const siblingDir = join(`${workspaceRoot}-sibling`, "assets");
  await mkdir(siblingDir, { recursive: true });
  const siblingFile = join(siblingDir, "icon.png");
  await writeFile(siblingFile, tinyPng);

  // Act
  const parsed = parseProjectFaviconPath(siblingFile, workspaceRoot);
  const catalog = await factory.listProjects();
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  expect(parsed).toBe(null);
  assert(catalog.ok);
  expect(catalog.value.projects[0]?.faviconUrl).toBe(null);
  assert(!favicon.ok);
  expect(favicon.error.code).toBe("not_found");
});

it("a remote T3 Code project cannot expose a file from the backend host", async (context) => {
  // Arrange
  const { factory, project } = await faviconProject(context, {
    endpoint: "https://t3.example.invalid/mcp",
  });

  // Act
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  assert(!favicon.ok);
  expect(favicon.error.code).toBe("not_found");
});

it("a project from an earlier connection cannot expose its repository favicon", async (context) => {
  // Arrange
  const { factory, project } = await faviconProject(context);
  assert((await factory.configureConnection({ endpoint: "http://localhost:4773/mcp" })).ok);

  // Act
  const favicon = await factory.getProjectFavicon(project.id);

  // Assert
  assert(!favicon.ok);
  expect(favicon.error.code).toBe("not_found");
});
