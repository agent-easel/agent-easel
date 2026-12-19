import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, globSync } from "node:fs";
import { pathToFileURL } from "node:url";

const reviewAndRootProse = new Set([
  "README.md",
  "CONTRIBUTING.md",
  "GLOSSARY.md",
  "AGENTS.md",
  "CLAUDE.md",
  "CHANGELOG.md",
  "CODE_OF_CONDUCT.md",
  "SECURITY.md",
  "SUPPORT.md",
  "LICENSE",
  ".github/pull_request_template.md",
  "sentinel.config.yaml",
]);

function isProse(path) {
  return (
    reviewAndRootProse.has(path) ||
    /^docs\/(?:[^/]+\/)*[^/]+\.md$/.test(path) ||
    /^\.agents\/rules\/[^/]+\.md$/.test(path)
  );
}

const phoneJourneyFile = /^tests\/mobile-[^/]*\.e2e\.ts$/;

export function nativePlatform(path) {
  const native = /^apps\/mobile\/(?:Modules\/[^/]+\/)?(ios|android)\//.exec(path);
  if (native) return native[1];
  if (/^apps\/mobile\/Modules\/[^/]+\/Package\.swift$/.test(path)) return "ios";
  if (
    /^apps\/mobile\/scripts\/(build-ios-simulator\.sh|ci-simulator\.xcconfig|verify-ios-archive\.sh)$/.test(
      path,
    )
  )
    return "ios";
  if (path === "apps/mobile/scripts/verify-android-apk.sh") return "android";
  if (path === "scripts/phone-ios-runner.sh" || path === "scripts/phone-ios-stage.sh") return "ios";
  return undefined;
}

function isPhoneOwned(path) {
  return (
    path.startsWith("apps/mobile/") ||
    phoneJourneyFile.test(path) ||
    path === "tests/support/mobile.ts" ||
    path.startsWith("tests/support/phone-") ||
    path === "tests/support/stop-on-signal.ts" ||
    path.startsWith("patches/nitro-ui-") ||
    path === "scripts/phone-build-cache.mjs" ||
    path === "scripts/phone-journeys.mjs" ||
    path === "scripts/phone-ios-runner.sh" ||
    path === "scripts/phone-ios-stage.sh" ||
    path === ".github/workflows/warm-phone-builds.yml" ||
    path === ".github/workflows/phone-journeys.yml"
  );
}

const phoneSharedInputs = new Set([
  "e2e.config.ts",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "tsconfig.json",
  ".node-version",
  ".npmrc",
  "scripts/select-ui-journeys.mjs",
  ".github/workflows/ui-journeys.yml",
]);

const phoneSharedTrees = [
  "packages/contracts/",
  "packages/domain-validation/",
  "tests/support/fixture/",
];

export function shouldRunUiJourneys(paths) {
  return paths.length === 0 || !paths.every((path) => isProse(path) || isPhoneOwned(path));
}

export function phonePlatforms(paths) {
  const selected = new Set();
  for (const path of paths) {
    if (
      !isPhoneOwned(path) &&
      !phoneSharedInputs.has(path) &&
      !phoneSharedTrees.some((tree) => path.startsWith(tree))
    )
      continue;
    const platform = nativePlatform(path);
    if (!platform) return { ios: true, android: true };
    selected.add(platform);
  }
  return {
    ios: paths.length === 0 || selected.has("ios"),
    android: paths.length === 0 || selected.has("android"),
  };
}

// Map feature-owned code only. Shared components, infrastructure and unknown paths
// fall back to the full suite rather than guessing which journeys use them.
const journeyAreas = [
  [
    /^apps\/frontend\/src\/(?:routes\/run-composer\.tsx$|components\/(?:launch-picker-options|prompt-editor|prompt-images)\.)/,
    [
      "composer-launch-states",
      "composer-live",
      "composer-menus",
      "composer-menus-destructive",
      "run-images",
    ],
  ],
  [
    /^apps\/frontend\/src\/(?:routes\/flow-editor\.tsx$|components\/(?:flow-canvas|flow-block|flow-wires|block-inspector)\.)/,
    [
      "flow-authoring",
      "flow-readiness",
      "condition-block",
      "join-block",
      "wait-block",
      "continuation",
      "canvas-viewport",
      "studio-live",
    ],
  ],
  [
    /^apps\/(?:frontend\/src\/components\/studio-triggers\/|frontend\/src\/routes\/triggers\.tsx$|backend\/src\/triggers\/)/,
    ["studio-triggers", "run-evidence"],
  ],
  [
    /^apps\/(?:frontend\/src\/components\/chat-[^/]+\.|backend\/src\/chat-control\/)/,
    ["chat-control"],
  ],
  [
    /^apps\/frontend\/src\/components\/(?:appearance-settings|theme-color-settings|inherited-colors)\./,
    ["appearance", "theme-colors", "settings-navigation"],
  ],
  [
    /^apps\/frontend\/src\/components\/(?:keyboard-settings|canvas-shortcuts)\./,
    ["keyboard-shortcuts", "canvas-viewport"],
  ],
];

const journeyFile = /^tests\/[\w-]+\.e2e\.ts$/;
const unitTestFile =
  /^(?:apps\/[^/]+\/test\/[^/]+\.test\.ts|scripts\/(?:[^/]+\/)*[^/]+\.test\.[cm]?[jt]s)$/;

function journeysFor(path, availableSpecs) {
  if (isProse(path) || unitTestFile.test(path)) return [];
  if (journeyFile.test(path)) return availableSpecs.has(path) ? [path] : [];
  if (isPhoneOwned(path)) return [...availableSpecs].filter((spec) => phoneJourneyFile.test(spec));

  const area = journeyAreas.find(([pattern]) => pattern.test(path));
  const specs = area?.[1].map((name) => `tests/${name}.e2e.ts`);
  return specs?.every((spec) => availableSpecs.has(spec)) ? specs : null;
}

// null means the full suite; [] means no journeys are needed.
export function selectAffectedJourneys(paths, availableSpecs) {
  const selected = new Set();
  for (const path of paths) {
    const specs = journeysFor(path, availableSpecs);
    if (!specs) return null;
    for (const spec of specs) selected.add(spec);
  }
  return [...selected].sort((left, right) => left.localeCompare(right, "en"));
}

function gitPaths(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).split("\0").filter(Boolean);
}

function affectedPaths(base) {
  const commit = execFileSync(
    "git",
    ["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`],
    {
      encoding: "utf8",
    },
  ).trim();
  const fork = execFileSync("git", ["merge-base", commit, "HEAD"], { encoding: "utf8" }).trim();
  return [
    ...gitPaths("diff", "--no-renames", "--name-only", "-z", fork, "--"),
    ...gitPaths("ls-files", "--others", "--exclude-standard", "-z"),
  ];
}

function affected(args) {
  const run = args[0] === "--run";
  const [base = "origin/main", ...extra] = run ? args.slice(1) : args;
  if (extra.length || base.startsWith("-")) {
    throw new Error("Usage: node scripts/select-ui-journeys.mjs --affected [--run] [base-ref]");
  }
  const specs = selectAffectedJourneys(affectedPaths(base), new Set(globSync("tests/*.e2e.ts")));
  if (!run) {
    process.stdout.write(`${JSON.stringify(specs)}\n`);
    return;
  }
  const phoneSpecs = specs?.filter((spec) => phoneJourneyFile.test(spec)) ?? [];
  if (phoneSpecs.length) {
    process.stdout.write(
      `Affected phone journeys (run with pnpm test:e2e:ios or pnpm test:e2e:android):\n${phoneSpecs.join("\n")}\n`,
    );
  }
  const desktopSpecs = specs?.filter((spec) => !phoneJourneyFile.test(spec)) ?? null;
  runDesktopJourneys(desktopSpecs);
}

function runDesktopJourneys(specs) {
  if (specs?.length === 0) {
    process.stdout.write("No affected desktop journeys.\n");
    return;
  }
  process.stdout.write(
    specs === null ? "Running all UI journeys.\n" : `Running UI journeys:\n${specs.join("\n")}\n`,
  );
  const result = spawnSync("pnpm", ["test:e2e", ...(specs ?? [])], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

function selectForCi([base, head, ...extra]) {
  const push = extra.length === 1 && extra[0] === "--push";
  if (
    (!push && extra.length) ||
    !/^[a-f0-9]{40}$/.test(base ?? "") ||
    !/^[a-f0-9]{40}$/.test(head ?? "")
  ) {
    throw new Error("Usage: node scripts/select-ui-journeys.mjs <base-sha> <head-sha>");
  }
  // base...head diffs from the merge base. Disabling renames includes both sides.
  const range = push ? `${base}..${head}` : `${base}...${head}`;
  const paths =
    push && /^0+$/.test(base) ? [] : gitPaths("diff", "--no-renames", "--name-only", "-z", range);
  const { ios, android } = phonePlatforms(paths);
  const output = `run=${shouldRunUiJourneys(paths)}\nphone=${ios || android}\nios=${ios}\nandroid=${android}\n`;
  process.stdout.write(output);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args[0] === "--affected") affected(args.slice(1));
  else selectForCi(args);
}
