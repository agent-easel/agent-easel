import { spawnSync } from "node:child_process";
import { copyFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

export function enabled(condition, context, success = true) {
  if (condition === undefined) return success;
  if (typeof condition === "boolean") return success && condition;
  if (!success && !/\b(?:cancelled|success|failure|always)\(/.test(condition)) return false;
  const expression = condition.replace(/^\s*\${{(.*)}}\s*$/, "$1");
  return Boolean(
    runInNewContext(expression, {
      success: () => success,
      failure: () => !success,
      always: () => true,
      cancelled: () => false,
      ...context,
    }),
  );
}

function expand(value, context) {
  if (typeof value !== "string") return value;
  return value.replace(
    /\${{\s*([\w.-]+)\s*}}/g,
    (_, path) => path.split(".").reduce((object, key) => object?.[key], context) ?? "",
  );
}

export function envFor(values, context) {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, expand(value, context)]),
  );
}

function installFixtures(bin) {
  const bundle = join(bin, "bundle");
  copyFileSync(new URL("testflight-fixture.rb", import.meta.url), bundle);
  chmodSync(bundle, 0o755);
  const commands = {
    pnpm: "exit 0",
    dwarfdump: "echo 'UUID: 1234'",
    openssl: 'cat > "${!#}"',
    ditto: `app="$4/Payload/NitroUI.app"
      mkdir -p "$app"
      for file in NitroUI main.hbc Assets.car embedded.mobileprovision AppIcon60x60@2x.png; do echo data > "$app/$file"; done`,
    sips: "echo 'format: png pixelWidth: 120 pixelHeight: 120'",
    lipo: "echo arm64",
    security: "echo profile",
    codesign: `case "$*" in
      *--verify*) [[ "$INTERRUPT" != signing ]] ;;
      *--extract-certificates*) printf cert > "\${2#*=}0" ;;
      *--entitlements*) echo entitlements ;;
      *) echo 'Authority=Apple Distribution: Example (ABCDE12345)'; echo 'TeamIdentifier=ABCDE12345' ;;
    esac`,
    plutil: `if [[ "$*" == *" -- -" ]]; then cat >/dev/null; fi
    case "$*" in
      *Info.plist*) echo '{"CFBundleIdentifier":"app.agenteasel.mobile","CFBundleShortVersionString":"1.4.0","CFBundleVersion":"1","CFBundleExecutable":"NitroUI","DTPlatformName":"iphoneos","CFBundleIcons":{"CFBundlePrimaryIcon":{"CFBundleIconName":"AppIcon","CFBundleIconFiles":["AppIcon60x60"]}}}' ;;
      *TeamIdentifier*) echo '["ABCDE12345"]' ;;
      *ExpirationDate*) echo '2099-01-01T00:00:00Z' ;;
      *DeveloperCertificates.0*) echo Y2VydA== ;;
      *DeveloperCertificates*) echo 1 ;;
      *Provision*) exit 1 ;;
      *) echo '{"application-identifier":"ABCDE12345.app.agenteasel.mobile","com.apple.developer.team-identifier":"ABCDE12345","beta-reports-active":true}' ;;
    esac`,
  };
  for (const [command, body] of Object.entries(commands)) {
    writeFileSync(join(bin, command), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  }
}

function runStep(step, context, env) {
  if (step.uses?.startsWith("actions/upload-artifact@")) {
    const path = expand(step.with.path, context);
    if (step.with["retention-days"] !== 90 || step.with["if-no-files-found"] !== "error") {
      throw new Error(`Expected 90-day retention and failure on missing files for ${path}`);
    }
    if (path.endsWith("/mobile-release-allocation.json")) {
      JSON.parse(readFileSync(path, "utf8"));
      return { outputs: { "artifact-id": "124" } };
    }
    if (!path.endsWith(".enc") || !existsSync(path)) {
      throw new Error("Missing encrypted archive");
    }
    return { outputs: { "artifact-id": "123" } };
  }
  if (!step.run) return {};
  writeFileSync(env.GITHUB_OUTPUT, "");
  const result = spawnSync("bash", ["-e", "-c", step.run], {
    cwd: step["working-directory"],
    env: { ...env, ...envFor(step.env ?? {}, context) },
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  const outputs = Object.fromEntries(
    readFileSync(env.GITHUB_OUTPUT, "utf8")
      .trim()
      .split("\n")
      .map((line) => line.split("=")),
  );
  return { outputs, status: result.status, log: result.stdout + result.stderr };
}

export function runDelivery(job, bin, dir, runner, record) {
  installFixtures(bin);
  const context = {
    steps: {},
    github: { token: "fixture", run_attempt: runner.GITHUB_RUN_ATTEMPT },
    runner: { temp: dir },
    needs: { candidate: { outputs: { record: JSON.stringify(record) } } },
    inputs: {
      "mobile-version": "1.4.0",
      platforms: record ? "ios" : "both",
      "supported-desktop-versions": "1.1.0",
    },
    secrets: new Proxy({}, { get: () => "fixture" }),
  };
  const env = {
    ...runner,
    ...envFor(job.env, context),
    RUNNER_TEMP: dir,
    GITHUB_WORKSPACE: process.cwd(),
  };
  let failure;
  for (const step of job.steps) {
    if (!enabled(step.if, context, !failure)) continue;
    const result = runStep(step, context, env);
    if (result.status !== undefined && result.status !== 0) failure = result;
    if (step.id) context.steps[step.id] = result;
  }
  return failure ?? { status: 0 };
}
