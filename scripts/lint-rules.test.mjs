import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const vp = join(rootDir, "node_modules/.bin/vp");

function linesReportedByOnlyRule(t, plugin, rule, source) {
  const dir = mkdtempSync(join(tmpdir(), "lint-rules-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = {
    categories: { correctness: "off" },
    jsPlugins: [{ name: plugin, specifier: join(rootDir, `scripts/lint/${plugin}.mjs`) }],
    rules: { [`${plugin}/${rule}`]: "error" },
  };
  writeFileSync(join(dir, "oxlintrc.json"), JSON.stringify(config));
  writeFileSync(join(dir, "fixture.test.ts"), source);
  const result = spawnSync(
    vp,
    ["lint", "-c", join(dir, "oxlintrc.json"), "-f", "json", join(dir, "fixture.test.ts")],
    { cwd: rootDir, encoding: "utf8" },
  );
  return JSON.parse(result.stdout)
    .diagnostics.filter((diagnostic) => diagnostic.code === `${plugin}(${rule})`)
    .map((diagnostic) => diagnostic.labels[0].span.line);
}

await test("require-aaa rejects repeated or out-of-order labels and checks expression-bodied tests", (t) => {
  // Arrange
  const source = [
    'import test from "node:test";',
    'import { it } from "vite-plus/test";',
    'test("ordered", () => {',
    "  // Arrange",
    "  const a = 1;",
    "  // Act",
    "  const b = a + 1;",
    "  // Assert",
    "  void b;",
    "});",
    'test("arrange after act", () => {',
    "  // Arrange",
    "  // Act",
    "  // Arrange",
    "  // Assert",
    "});",
    'test("early assert", () => {',
    "  // Assert",
    "  // Act",
    "  // Assert",
    "});",
    'test("unlabelled expression", () => void 0);',
    'it("labelled expression", () =>',
    "  run(function* () {",
    "    // Act",
    "    yield 1;",
    "    // Assert",
    "  }));",
    'it("expression in wrong order", () =>',
    "  run(function* () {",
    "    // Assert",
    "    // Act",
    "  }));",
    "declare function run(body: () => Generator): void;",
  ].join("\n");

  // Act
  const lines = linesReportedByOnlyRule(t, "test-bodies", "require-aaa", source);

  // Assert
  assert.deepEqual(lines, [11, 17, 22, 29]);
});

await test("no-crypto-random-uuid covers browser globals, computed keys and destructuring", (t) => {
  // Arrange
  const source = [
    "crypto.randomUUID();",
    "globalThis.crypto.randomUUID();",
    "window.crypto.randomUUID();",
    "self.crypto?.randomUUID();",
    'crypto["randomUUID"]();',
    'window["crypto"][`randomUUID`]();',
    "const { randomUUID } = globalThis.crypto;",
    "crypto.getRandomValues(new Uint8Array(1));",
    "const other = { crypto: { randomUUID: () => '' } };",
    "other.crypto.randomUUID();",
  ].join("\n");

  // Act
  const lines = linesReportedByOnlyRule(t, "frontend-rules", "no-crypto-random-uuid", source);

  // Assert
  assert.deepEqual(lines, [1, 2, 3, 4, 5, 6, 7]);
});

await test("no-focused-or-skipped covers options and tests extended by journey support", (t) => {
  // Arrange
  const source = [
    'import test from "node:test";',
    'import { it } from "vite-plus/test";',
    'import { worldTest as phone, seedWorld } from "./support/phone-world.ts";',
    "test.only('a', () => {});",
    "it.skip('b', () => {});",
    "phone.only('c', () => {});",
    "phone('d', { skip: true }, () => {});",
    "test('e', { only: true }, () => {});",
    "test('f', { skip: 'later' }, () => {});",
    "test('g', { only: false, timeout: 1 }, () => {});",
    "test('h', { skip: process.platform !== 'darwin' }, () => {});",
    "seedWorld('i', { skip: true });",
  ].join("\n");

  // Act
  const lines = linesReportedByOnlyRule(t, "test-bodies", "no-focused-or-skipped", source);

  // Assert
  assert.deepEqual(lines, [4, 5, 6, 7, 8, 9]);
});

await test("no-raw-color-utility covers every utility, arbitrary properties and multi-part values", (t) => {
  // Arrange
  const source = [
    'export const raw1 = "p-2 bg-[#fff]";',
    'export const raw2 = "hover:border-t-[#ffffff]";',
    'export const raw3 = "shadow-[0_0_4px_#000]";',
    'export const raw4 = "caret-[rgb(0,0,0)]";',
    'export const raw5 = "text-[color:#f00]";',
    'export const raw6 = "[color:oklch(0.5_0_0)]";',
    "export const raw7 = `bg-[linear-gradient(90deg,#fff,transparent)] ${raw1}`;",
    'export const token1 = "bg-[var(--surface)] text-foreground";',
    'export const token2 = "bg-[url(#fade)] w-[calc(100%-8px)]";',
    'export const text = "See issue [#123] and rgb(1,2,3)";',
  ].join("\n");

  // Act
  const lines = linesReportedByOnlyRule(t, "frontend-rules", "no-raw-color-utility", source);

  // Assert
  assert.deepEqual(lines, [1, 2, 3, 4, 5, 6, 7]);
});

await test("no-arbitrary-font-size covers typed lengths and the font-size property", (t) => {
  // Arrange
  const source = [
    'export const size1 = "text-[13px]";',
    'export const size2 = "md:text-[length:.8rem]";',
    'export const size3 = "[font-size:13px]";',
    'export const token = "text-sm [font-size:inherit] text-[var(--x)]";',
  ].join("\n");

  // Act
  const lines = linesReportedByOnlyRule(t, "frontend-rules", "no-arbitrary-font-size", source);

  // Assert
  assert.deepEqual(lines, [1, 2, 3]);
});
