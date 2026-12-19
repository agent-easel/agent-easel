import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { phoneCacheKey } from "./phone-build-cache.mjs";

const workflowPath = ".github/workflows/phone-journeys.yml";
const workflow = readFileSync(new URL(`../${workflowPath}`, import.meta.url), "utf8");
const phone = parse(workflow);
const steps = phone.jobs["ios-build"].steps;
const androidSteps = phone.jobs["android-build"].steps;
const app = steps.find((step) => step.id === "app");

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "phone build-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (path, data, mode) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data, { mode });
  };
  return { dir, write };
}

function checkout(t, platform = "ios") {
  const { dir, write } = fixture(t);
  const git = (...args) => execFileSync("git", args, { cwd: dir });
  git("init", "--quiet");
  write(workflowPath, workflow);
  const key = (toolchain = { xcode: "27" }) => {
    git("add", "-A");
    return phoneCacheKey(dir, platform, toolchain);
  };
  return { dir, write, key };
}

await test("journeys, phone tests, Android, backend and simulator execution reuse the same iOS archive", (t) => {
  // Arrange
  const { key, write } = checkout(t);
  const before = key();
  write("tests/mobile-connect.e2e.ts", "journey");
  write("apps/mobile/test/App.test.tsx", "unit");
  write("apps/mobile/android/app/build.gradle.kts", "android");
  write("apps/mobile/Modules/DeviceAccess/android/build.gradle", "module");
  write("apps/backend/src/server.ts", "backend");
  const updated = workflow.replace("runs-on: macos-15", "runs-on: macos-next");
  write(workflowPath, updated);

  // Act
  const after = key();

  // Assert
  assert.notEqual(updated, workflow);
  assert.equal(after, before);
});

for (const input of [
  "apps/mobile/src/App.tsx",
  "apps/mobile/src/assets/icons/history.svg",
  "apps/mobile/Modules/DeviceAccess/src/specs/DeviceAccess.nitro.ts",
  "apps/mobile/Modules/PlatformChrome/ios/ScreenAnchorView.swift",
  "apps/mobile/ios/NitroUI.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved",
  "apps/mobile/ios/Simulator.entitlements",
  "apps/mobile/scripts/build-ios-simulator.sh",
  "apps/mobile/scripts/ci-simulator.xcconfig",
  "apps/mobile/app.json",
  "apps/mobile/package.json",
  "packages/contracts/src/index.ts",
  "packages/domain-validation/package.json",
  "packages/domain-validation/src/index.ts",
  "patches/nitro-ui-bundler@0.4.0.patch",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "package.json",
  ".node-version",
  ".npmrc",
  "tsconfig.base.json",
  "scripts/phone-build-cache.mjs",
]) {
  await test(`a change to ${input} invalidates the iOS archive`, (t) => {
    // Arrange
    const { key, write } = checkout(t);
    write(input, "original");
    const before = key();

    // Act
    write(input, "changed");
    const after = key();

    // Assert
    assert.notEqual(after, before);
  });
}

await test("the key includes paths, build settings and the active toolchain", (t) => {
  // Arrange
  const { dir, key, write } = checkout(t);
  const original = "apps/mobile/src/old.ts";
  write(original, "same content");
  const before = key();

  // Act
  const upgraded = key({ xcode: "28" });
  write(workflowPath, workflow.replace("build:ios", "build:another"));
  const reconfigured = key();
  write(workflowPath, workflow);
  rmSync(join(dir, original));
  write("apps/mobile/src/new.ts", "same content");
  const renamed = key();

  // Assert
  assert.equal(new Set([before, upgraded, reconfigured, renamed]).size, 4);
});

for (const platform of ["ios", "android"]) {
  await test(`only the exact ${platform} key is restored, and release validation and forks cannot publish`, () => {
    // Arrange
    const steps = phone.jobs[`${platform}-build`].steps;
    // Act
    const signature = steps.find((step) => step.id === "signature");
    const restore = steps.find((step) => step.id === "restore");
    const save = steps.find((step) => step.uses?.startsWith("actions/cache/save@"));

    // Assert
    assert.equal(phone.on.workflow_call.inputs["use-cache"].default, false);
    assert.equal(signature.if, "inputs.use-cache && inputs.sha == github.sha");
    assert.equal(restore.if, "steps.signature.outputs.key");
    assert.deepEqual(restore.with, {
      key: "${{ steps.signature.outputs.key }}",
      path: "${{ runner.temp }}/${{ env.APP_FILE }}",
    });
    assert.deepEqual(save.with, restore.with);
    assert.match(
      save.if,
      /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/,
    );
    assert.match(save.if, /github\.event\.pull_request\.user\.login != 'dependabot\[bot\]'/);
    assert.ok(save.if.includes("github.actor != 'dependabot[bot]'"));
    assert.ok(save.if.includes("!startsWith(github.ref, 'refs/heads/dependabot/')"));
    assert.match(save.if, /steps\.app\.outputs\.built == 'true' && steps\.signature\.outputs\.key/);
    assert.match(
      steps.find((step) => step.id === "app").env.EXACT_HIT,
      /steps\.restore\.outputs\.cache-hit == 'true'/,
    );
  });
}

await test("the APK tracks shared, native, signing and tool inputs, and ignores iOS and tests", (t) => {
  // Arrange
  const { key, write } = checkout(t, "android");
  const baseline = key({ java: "17" });
  write("apps/mobile/ios/Simulator.entitlements", "ios");
  write("apps/mobile/Modules/DeviceAccess/ios/ConnectionStore.swift", "ios");
  write("apps/mobile/Modules/DeviceAccess/Package.swift", "ios");
  write("tests/mobile-connect.e2e.ts", "test");
  write("apps/mobile/test/App.test.tsx", "test");

  // Act
  const unchanged = key({ java: "17" });
  const changed = [
    "apps/mobile/android/app/debug.keystore",
    "apps/mobile/android/gradle/wrapper/gradle-wrapper.properties",
    "apps/mobile/Modules/DeviceAccess/android/build.gradle",
    "apps/mobile/android/app/src/main/AndroidManifest.xml",
    "apps/mobile/src/App.tsx",
    "packages/contracts/src/index.ts",
    "packages/domain-validation/src/index.ts",
    "pnpm-lock.yaml",
    "patches/nitro-ui-navigation@0.4.0.patch",
    "apps/mobile/scripts/verify-android-apk.sh",
  ].map((file) => {
    write(file, "input");
    return key({ java: "17" });
  });
  const upgraded = key({ java: "21" });

  // Assert
  assert.equal(unchanged, baseline);
  assert.equal(new Set([baseline, ...changed, upgraded]).size, changed.length + 2);
});

function simulatorJob(t) {
  const { dir, write } = fixture(t);
  const verify = "apps/mobile/scripts/verify-ios-archive.sh";
  write(verify, readFileSync(new URL(`../${verify}`, import.meta.url)));
  const product = "apps/mobile/.nitro/build/Build/Products/Release-iphonesimulator/NitroUI.app";
  write(`${product}/NitroUI`, "executable", 0o755);
  write(`${product}/main.hbc`, "bundle");
  write(`${product}/_CodeSignature/CodeResources`, "bundle");
  const stub = (name, body) => write(name, `#!/bin/sh\n${body}\n`, 0o755);
  stub("pnpm", 'echo "$*"');
  stub("lipo", "echo arm64");
  stub(
    "plutil",
    'case "$2" in CFBundleIdentifier) echo app.agenteasel.mobile;; DTPlatformName) echo iphonesimulator;; esac',
  );
  stub("codesign", 'cmp "$4/main.hbc" "$4/_CodeSignature/CodeResources"');
  const output = join(dir, "output");
  const run = (hit) => {
    write("output", "");
    const result = spawnSync("bash", ["-e", "-c", app.run], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: dir,
        EXACT_HIT: String(hit),
      },
    });
    return { ...result, output: readFileSync(output, "utf8") };
  };
  const archive = (bundle) => {
    write(`${product}/main.hbc`, bundle);
    execFileSync("tar", ["-czf", "NitroUI.app.tar.gz", "-C", dirname(product), "NitroUI.app"], {
      cwd: dir,
    });
    write(`${product}/main.hbc`, "bundle");
  };
  return { run, write, product, archive };
}

await test("an exact hit verifies and reuses the archive without invoking the compiler again", (t) => {
  // Arrange
  const { run } = simulatorJob(t);
  const miss = run(false);

  // Act
  const hit = run(true);

  // Assert
  assert.equal(miss.status, 0, miss.stderr);
  assert.equal(miss.output, "built=true\n");
  assert.equal(hit.status, 0, hit.stderr);
  assert.doesNotMatch(hit.stdout, /build:ios/);
  assert.equal(hit.output, "");
});

for (const { scenario, hit, arrange } of [
  { scenario: "a missing archive", hit: true },
  {
    scenario: "a corrupt gzip",
    hit: true,
    arrange: ({ write }) => write("NitroUI.app.tar.gz", "truncated"),
  },
  { scenario: "a broken signature", hit: true, arrange: ({ archive }) => archive("tampered") },
  { scenario: "a partial key match", hit: false, arrange: ({ archive }) => archive("bundle") },
]) {
  await test(`${scenario} forces a fresh simulator build`, (t) => {
    // Arrange
    const job = simulatorJob(t);
    arrange?.(job);

    // Act
    const result = job.run(hit);

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /build:ios/);
    assert.equal(result.output, "built=true\n");
  });
}

await test("a freshly built archive must also have a valid resource signature", (t) => {
  // Arrange
  const { run, write, product } = simulatorJob(t);
  write(`${product}/main.hbc`, "tampered");

  // Act
  const result = run(false);

  // Assert
  assert.notEqual(result.status, 0);
  assert.equal(result.output, "");
});

function emulatorJob(t, cached, fresh = "verified", exact = true) {
  const { dir, write } = fixture(t);
  const step = androidSteps.find((item) => item.id === "app");
  const file = phone.jobs["android-build"].env.APP_FILE;
  const apk = "apps/mobile/android/app/build/outputs/apk/release/app-release.apk";
  if (cached !== undefined) write(file, cached);
  write(apk, fresh);
  write("output", "");
  write("apps/mobile/scripts/verify-android-apk.sh", 'test "$(cat "$1")" = verified\n');
  write("cmdline-tools/latest/bin/sdkmanager", "#!/bin/sh\necho sdkmanager\n", 0o755);
  write("pnpm", '#!/bin/sh\necho "$*"\n', 0o755);
  const result = spawnSync("bash", ["-e", "-c", step.run], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      ANDROID_HOME: dir,
      RUNNER_TEMP: dir,
      APP_FILE: file,
      GITHUB_OUTPUT: join(dir, "output"),
      EXACT_HIT: String(exact),
    },
  });
  return {
    ...result,
    output: readFileSync(join(dir, "output"), "utf8"),
    apk: readFileSync(join(dir, file), "utf8"),
  };
}

await test("an exact validated APK hit skips the NDK installation and Gradle", (t) => {
  // Act
  const result = emulatorJob(t, "verified");

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /sdkmanager|build:android/);
  assert.equal(result.output, "");
});

for (const [scenario, cached, exact] of [
  ["corrupt APK", "damaged", true],
  ["missing APK", undefined, true],
  ["partial key match", "verified", false],
]) {
  await test(`Android rebuilds on a ${scenario} and verifies the x86_64 APK`, (t) => {
    // Act
    const result = emulatorJob(t, cached, "verified", exact);

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /build:android --abi x86_64/);
    assert.equal(result.apk, "verified");
    assert.equal(result.output, "built=true\n");
  });
}

await test("an invalid fresh APK fails the job before publishing", (t) => {
  // Act
  const result = emulatorJob(t, "damaged", "bad signature");

  // Assert
  assert.notEqual(result.status, 0);
  assert.equal(result.output, "");
});
