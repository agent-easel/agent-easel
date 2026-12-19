import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { nativePlatform } from "./select-ui-journeys.mjs";

const workflowPath = ".github/workflows/phone-journeys.yml";
const warmPath = ".github/workflows/warm-phone-builds.yml";

function gitPathspec(pattern) {
  return pattern.startsWith("!") ? `:(glob,exclude)${pattern.slice(1)}` : `:(glob)${pattern}`;
}

export function phoneCacheKey(root, platform, toolchain) {
  const workflow = parse(readFileSync(join(root, workflowPath), "utf8"));
  const paths = parse(readFileSync(join(root, warmPath), "utf8")).on.push.paths;
  const inputs = paths
    .filter((path) => path !== workflowPath && path !== warmPath)
    .map(gitPathspec);
  const tracked = execFileSync("git", ["ls-files", "--stage", "-z", "--", ...inputs], {
    cwd: root,
    encoding: "utf8",
  });
  const build = workflow.jobs[`${platform}-build`];
  const digest = createHash("sha256").update(
    JSON.stringify({ paths, build, env: workflow.env, toolchain }),
  );
  for (const entry of tracked.split("\0")) {
    const owner = nativePlatform(entry.slice(entry.indexOf("\t") + 1));
    if (!owner || owner === platform) digest.update(entry).update("\0");
  }
  return `phone-${platform}-v1-${digest.digest("hex")}`;
}

const version = (command, ...args) => execFileSync(command, args, { encoding: "utf8" }).trim();

function nativeTools(platform) {
  if (platform === "ios")
    return {
      macOS: version("sw_vers", "-buildVersion"),
      xcode: version("xcodebuild", "-version"),
      sdk: version("xcrun", "--sdk", "iphonesimulator", "--show-sdk-build-version"),
    };
  if (platform !== "android") throw new Error("Specify ios or android");
  const sdk = process.env.ANDROID_HOME;
  return {
    java: version(join(process.env.JAVA_HOME, "bin/java"), "--version"),
    sdk: readFileSync(join(sdk, "platforms/android-36/source.properties"), "utf8"),
    buildTools: readFileSync(join(sdk, "build-tools/35.0.0/source.properties"), "utf8"),
  };
}

if (import.meta.main) {
  const platform = process.argv[2];
  const key = phoneCacheKey(process.cwd(), platform, {
    os: process.platform,
    architecture: process.arch,
    ...nativeTools(platform),
    node: process.version,
    pnpm: version("pnpm", "--version"),
    bun: version("bun", "--revision"),
  });
  console.log(`key=${key}`);
}
