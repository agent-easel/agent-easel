import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

function stripCode(body) {
  let fence;
  return (
    body
      .replace(/\r\n?/g, "\n")
      // GitHub hides everything after an unclosed comment.
      .replace(/<!--[\s\S]*?(?:-->|$(?![\s\S]))/g, "")
      .split("\n")
      .filter((line) => {
        const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
        if (fence) {
          if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`).test(line)) {
            fence = undefined;
          }
          return false;
        }
        if (marker) {
          fence = marker[1];
          return false;
        }
        return !/^(?: {4}|\t)/.test(line);
      })
      .join("\n")
      // Code spans end at a blank line, so a stray backtick cannot hide later sections.
      .split(/\n[ \t]*\n/)
      .map((paragraph) => paragraph.replace(/(`+)[\s\S]*?(?<!`)\1(?!`)/g, ""))
      .join("\n\n")
  );
}

function labelEnd(text, start) {
  let depth = 1;
  for (let index = start; index < text.length; index++) {
    if (text[index] === "\\") {
      index++;
      continue;
    }
    if (text[index] === "[") depth++;
    if (text[index] === "]") depth--;
    if (depth === 0) return index;
  }
  return -1;
}

const imageTarget =
  /^\((?:<(https:\/\/[^\s<>]+)>|(https:\/\/[^\s)]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/;

function httpsImages(block) {
  const images = [];
  // An odd run of backslashes escapes the `!`, which then renders as text.
  for (const match of block.matchAll(/(?<!\\)(?:\\\\)*!\[/g)) {
    const end = labelEnd(block, match.index + match[0].length);
    const target = end === -1 ? null : imageTarget.exec(block.slice(end + 1));
    if (target) images.push(target[1] ?? target[2]);
  }
  return images;
}

function missingLabels(cells) {
  const [before, after] = labels.map((_, column) => httpsImages(cells[column] ?? ""));
  return [
    ...(before.length === 0 ? ["Before"] : []),
    ...(after.some((image) => !before.includes(image)) ? [] : ["After"]),
  ];
}

function subsection(section, label) {
  return (
    section.match(
      new RegExp(`^### ${label}\\s*\\n([\\s\\S]*?)(?=^### |$(?![\\s\\S]))`, "m"),
    )?.[1] ?? ""
  );
}

function tableCells(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

const labels = ["Before", "After"];

function isEvidenceTable(header, delimiter) {
  const delimiterCells = tableCells(delimiter);
  return (
    header.length === 2 &&
    header.every((cell, index) => cell === labels[index]) &&
    delimiterCells.length === 2 &&
    delimiterCells.every((cell) => /^:?-+:?$/.test(cell))
  );
}

// Missing labels of the most complete row, so one row must pair a Before and an After image.
export function checkUiEvidence(body) {
  const section =
    stripCode(body).match(/^## UI screenshots\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1] ?? "";
  if (/\p{L}/u.test(subsection(section, "No UI evidence"))) return [];
  const lines = section.split("\n");
  let missing = labels;
  for (let index = 0; index + 1 < lines.length; index++) {
    if (!isEvidenceTable(tableCells(lines[index]), lines[index + 1])) continue;
    for (let row = index + 2; row < lines.length && lines[row].includes("|"); row++) {
      const rowMissing = missingLabels(tableCells(lines[row]));
      if (rowMissing.length < missing.length) missing = rowMissing;
    }
  }
  return missing;
}

function readBody(args) {
  const [mode, value] = args;
  if (args.length === 2 && mode === "--body-file" && value) {
    return readFileSync(value === "-" ? 0 : value, "utf8");
  }
  if (args.length === 2 && mode === "--pr" && /^[1-9]\d*$/.test(value)) {
    const repo = process.env.GITHUB_REPOSITORY;
    const command = repo
      ? ["api", `repos/${repo}/pulls/${value}`]
      : ["pr", "view", value, "--json", "body"];
    return JSON.parse(execFileSync("gh", command, { encoding: "utf8" })).body ?? "";
  }
  throw new Error("Usage: check-ui-evidence.mjs --body-file <path|-> | --pr <number>");
}

if (import.meta.main) {
  try {
    for (const label of checkUiEvidence(readBody(process.argv.slice(2)))) {
      console.error(
        `::error::UI changes require a row of the "| Before | After |" table in "## UI screenshots" with an embedded HTTPS image in its ${label} column, and different images in both; a change without visible UI impact states why under "### No UI evidence" instead. Capture screenshots with \`pnpm e2e:evidence --base <ref> <spec> --output <dir>\`; .github/pull_request_template.md shows the table.`,
      );
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
