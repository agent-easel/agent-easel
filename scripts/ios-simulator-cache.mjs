import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const workflowPath = ".github/workflows/phone-journeys.yml";

function gitPathspec(pattern) {
  return pattern.startsWith("!") ? `:(glob,exclude)${pattern.slice(1)}` : `:(glob)${pattern}`;
}

export function simulatorCacheKey(root, toolchain) {
  const workflow = parse(readFileSync(join(root, workflowPath), "utf8"));
  const paths = workflow.on.push.paths;
  const inputs = paths.filter((path) => path !== workflowPath).map(gitPathspec);
  const tracked = execFileSync("git", ["ls-files", "--stage", "-z", "--", ...inputs], {
    cwd: root,
  });
  const build = workflow.jobs["ios-build"];
  const digest = createHash("sha256")
    .update(JSON.stringify({ paths, build, env: workflow.env, toolchain }))
    .update(tracked)
    .digest("hex");
  return `ios-simulator-v1-${digest}`;
}

if (import.meta.main) {
  const version = (command, ...args) => execFileSync(command, args, { encoding: "utf8" }).trim();
  const key = simulatorCacheKey(process.cwd(), {
    architecture: process.arch,
    macOS: version("sw_vers", "-buildVersion"),
    xcode: version("xcodebuild", "-version"),
    sdk: version("xcrun", "--sdk", "iphonesimulator", "--show-sdk-build-version"),
    node: process.version,
    pnpm: version("pnpm", "--version"),
    bun: version("bun", "--revision"),
  });
  console.log(`key=${key}`);
}
