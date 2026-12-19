import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const workflowPath = ".github/workflows/phone-journeys.yml";
const inputs = [
  "apps/mobile",
  ":(exclude)apps/mobile/test",
  ":(exclude)apps/mobile/vite.config.ts",
  ":(exclude)apps/mobile/tsconfig.test.json",
  "packages/contracts",
  "packages/domain-validation",
  "patches",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ".npmrc",
  ".node-version",
  "tsconfig.base.json",
  "tsconfig.json",
  "scripts/phone-build-cache.mjs",
];

function nativePlatform(path) {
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
  return undefined;
}

export function phoneCacheKey(root, platform, toolchain) {
  const workflow = parse(readFileSync(join(root, workflowPath), "utf8"));
  const tracked = execFileSync("git", ["ls-files", "--stage", "-z", "--", ...inputs], {
    cwd: root,
    encoding: "utf8",
  });
  const build = workflow.jobs[`${platform}-build`];
  const digest = createHash("sha256").update(
    JSON.stringify({ inputs, build, env: workflow.env, toolchain }),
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
