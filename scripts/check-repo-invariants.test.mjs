import assert from "node:assert/strict";
import test from "node:test";
import {
  checkActionPins,
  checkMarkdownLinks,
  checkPackageInvariants,
  checkToolchain,
  isWorkspaceManifest,
} from "./check-repo-invariants.mjs";

await test("accepts valid relative Markdown links and heading anchors", () => {
  // Arrange
  const files = new Map([
    [
      "docs/a.md",
      "# Alpha\n\n## My Section\n\nSee [B](b.md#target-heading) and [local](#my-section).\n",
    ],
    ["docs/b.md", "# Beta\n\n## Target heading\n"],
  ]);

  // Act
  const issues = checkMarkdownLinks(files);

  // Assert
  assert.deepEqual(issues, []);
});

await test("reports broken relative file links and missing heading anchors", () => {
  // Arrange
  const files = new Map([
    ["docs/a.md", "# Alpha\n\nSee [missing](gone.md) and [bad anchor](b.md#nope).\n"],
    ["docs/b.md", "# Beta\n\n## Real heading\n"],
  ]);

  // Act
  const issues = checkMarkdownLinks(files);

  // Assert
  assert.equal(issues.length, 2);
  assert.match(issues[0], /broken file link/);
  assert.match(issues[1], /broken anchor/);
});

await test("flags desktop version drift and non-exact dependency ranges", () => {
  // Arrange
  const packages = new Map([
    ["package.json", { version: "1.0.1", dependencies: { effect: "4.1.2" } }],
    ["apps/desktop/package.json", { version: "1.0.0", devDependencies: { electron: "^35.0.0" } }],
  ]);

  // Act
  const issues = checkPackageInvariants(packages, "1.0.1");

  // Assert
  assert.equal(issues.length, 2);
  assert.match(issues[0], /version mismatch/);
  assert.match(issues[1], /electron must use an exact version, found "\^35\.0\.0"/);
});

await test("workspace manifests follow the pnpm workspace globs", () => {
  // Arrange
  const workspace =
    "packages:\n  - apps/*\n  - apps/mobile/Modules/*\n  - packages/*\nallowBuilds:\n  esbuild: true\n";
  const paths = [
    "package.json",
    "apps/backend/package.json",
    "apps/mobile/Modules/PlatformChrome/package.json",
    "packages/contracts/package.json",
    "apps/backend/test/package.json",
    "tests/package.json",
  ];

  // Act
  const manifests = paths.filter((path) => isWorkspaceManifest(path, workspace));

  // Assert
  assert.deepEqual(manifests, [
    "package.json",
    "apps/backend/package.json",
    "apps/mobile/Modules/PlatformChrome/package.json",
    "packages/contracts/package.json",
  ]);
});

await test("rejects floating external ranges and tags but accepts exact versions and workspace links", () => {
  // Arrange
  const packages = new Map([
    [
      "package.json",
      {
        name: "root",
        version: "1.0.1",
        devDependencies: { a: ">=4.1.2", b: "*", c: "4.x", d: "latest", e: "~1.2.3" },
      },
    ],
    [
      "packages/contracts/package.json",
      { name: "@agent-easel/contracts", dependencies: { effect: "4.1.2", pre: "1.0.0-beta.3" } },
    ],
    [
      "apps/backend/package.json",
      {
        name: "@agent-easel/backend",
        dependencies: { "@agent-easel/contracts": "workspace:*", outside: "workspace:*" },
      },
    ],
    [
      "apps/frontend/package.json",
      { name: "@agent-easel/frontend", dependencies: { "@agent-easel/contracts": "workspace:^" } },
    ],
  ]);

  // Act
  const issues = checkPackageInvariants(packages, "1.0.1");

  // Assert
  assert.deepEqual(issues, [
    'package.json: devDependencies.a must use an exact version, found ">=4.1.2"',
    'package.json: devDependencies.b must use an exact version, found "*"',
    'package.json: devDependencies.c must use an exact version, found "4.x"',
    'package.json: devDependencies.d must use an exact version, found "latest"',
    'package.json: devDependencies.e must use an exact version, found "~1.2.3"',
    'apps/backend/package.json: dependencies.outside must use an exact version, found "workspace:*"',
    'apps/frontend/package.json: dependencies.@agent-easel/contracts must use "workspace:*", found "workspace:^"',
  ]);
});

await test("reports Node and pnpm versions that drift from the engines", () => {
  // Arrange
  const rootPkg = { engines: { node: "26.1.0", pnpm: "11.2.0" }, packageManager: "pnpm@11.1.0" };
  const nodeVersionFiles = new Map([
    [".node-version", "26.1.0\n"],
    [".nvmrc", "26.0.0\n"],
  ]);

  // Act
  const issues = checkToolchain(rootPkg, nodeVersionFiles);

  // Assert
  assert.deepEqual(issues, [
    ".nvmrc: 26.0.0 !== engines.node (26.1.0) in package.json",
    "package.json: packageManager (pnpm@11.1.0) !== engines.pnpm (11.2.0)",
  ]);
});

await test("requires every action to be pinned to one full commit SHA with its version", () => {
  // Arrange
  const [first, second] = ["a", "b"].map((digit) => digit.repeat(40));
  const workflows = new Map([
    [
      ".github/workflows/a.yml",
      [
        "jobs:",
        "  check:",
        "    steps:",
        `      - uses: actions/checkout@${first} # v7.0.1`,
        "      - uses: actions/setup-node@v7 # v7.0.0",
        `      - name: Cache`,
        `        uses: actions/cache@${first}`,
        "      - { uses: actions/labeler@v5 }",
        "      - run: |",
        "          uses: not/an-action@v1",
        "  reusable:",
        "    uses: ./.github/workflows/b.yml",
      ].join("\n"),
    ],
    [
      ".github/workflows/b.yml",
      [
        "jobs:",
        "  check:",
        "    steps:",
        `      - uses: actions/checkout@${second} # v7.0.2`,
        `      - uses: actions/cache/restore@${first} # v6.1.0`,
        `      - uses: actions/cache/save@${first} # v6.1.0`,
      ].join("\n"),
    ],
  ]);

  // Act
  const issues = checkActionPins(workflows);

  // Assert
  assert.deepEqual(issues, [
    '.github/workflows/a.yml: pin actions/setup-node@v7 to a full commit SHA followed by "# vX.Y.Z"',
    `.github/workflows/a.yml: pin actions/cache@${first} to a full commit SHA followed by "# vX.Y.Z"`,
    '.github/workflows/a.yml: pin actions/labeler@v5 to a full commit SHA followed by "# vX.Y.Z"',
    `.github/workflows/b.yml: actions/checkout is pinned to ${second} # v7.0.2 here and ${first} # v7.0.1 elsewhere`,
  ]);
});
