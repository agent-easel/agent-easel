import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vite-plus/test";
import { APPEARANCE_COLOR_TOKENS } from "@agent-easel/contracts";

function extractCssBlock(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`styles.css has no "${selector}" block`);
  const openBrace = css.indexOf("{", start);
  let depth = 0;
  for (let index = openBrace; index < css.length; index++) {
    if (css[index] === "{") depth++;
    else if (css[index] === "}") {
      depth--;
      if (depth === 0) return css.slice(openBrace + 1, index);
    }
  }
  throw new Error(`styles.css "${selector}" block is not closed`);
}

function declaredCustomProperties(block: string): Set<string> {
  return new Set(Array.from(block.matchAll(/--([a-z0-9-]+)\s*:/g), (match) => match[1]!));
}

function themeColorMappings(block: string): Map<string, string> {
  return new Map(
    Array.from(block.matchAll(/--color-([a-z0-9-]+)\s*:\s*var\(--([a-z0-9-]+)\)\s*;/g), (match) => [
      match[1]!,
      match[2]!,
    ]),
  );
}

it("every contract appearance color token is defined in Dark, Light, and @theme inline", () => {
  // Arrange
  const css = readFileSync(fileURLToPath(new URL("../src/styles.css", import.meta.url)), "utf8");
  const darkTokens = declaredCustomProperties(extractCssBlock(css, ":root {"));
  const lightTokens = declaredCustomProperties(
    extractCssBlock(css, ':root[data-appearance="light"] {'),
  );
  const themeColors = themeColorMappings(extractCssBlock(css, "@theme inline {"));

  // Act
  const missingInDark = APPEARANCE_COLOR_TOKENS.filter((token) => !darkTokens.has(token));
  const missingInLight = APPEARANCE_COLOR_TOKENS.filter((token) => !lightTokens.has(token));
  const missingInTheme = APPEARANCE_COLOR_TOKENS.filter(
    (token) => themeColors.get(token) !== token,
  );
  const contractSet = new Set<string>(APPEARANCE_COLOR_TOKENS);
  const extraInTheme = [...themeColors.keys()].filter((token) => !contractSet.has(token));

  // Assert
  expect(missingInDark).toStrictEqual([]);
  expect(missingInLight).toStrictEqual([]);
  expect(missingInTheme).toStrictEqual([]);
  expect(extraInTheme).toStrictEqual([]);
});

it("token extraction rejects a stylesheet whose Light block is missing", () => {
  // Arrange
  const css = ":root {\n  --surface: #000;\n}\n";

  // Act
  const extractLight = () => extractCssBlock(css, ':root[data-appearance="light"] {');

  // Assert
  expect(extractLight).toThrow('styles.css has no ":root[data-appearance="light"] {" block');
});
