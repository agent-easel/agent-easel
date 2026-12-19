import assert from "node:assert/strict";
import test from "node:test";
import {
  selectAffectedJourneys,
  phonePlatforms,
  shouldRunUiJourneys,
} from "./select-ui-journeys.mjs";

await test("documentation and review-only changes skip journeys", () => {
  // Arrange
  const paths = [
    "docs/testing.md",
    "docs/agents/domain.md",
    "README.md",
    "CONTRIBUTING.md",
    "GLOSSARY.md",
    "AGENTS.md",
    "LICENSE",
    ".github/pull_request_template.md",
    "sentinel.config.yaml",
    ".agents/rules/tests.md",
  ];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, false);
});

await test("frontend changes run journeys", () => {
  // Arrange
  const paths = ["apps/frontend/src/main.tsx"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("backend changes run journeys", () => {
  // Arrange
  const paths = ["apps/backend/src/server.ts"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("workflow changes run journeys", () => {
  // Arrange
  const paths = [".github/workflows/ui-journeys.yml"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("unknown paths run journeys", () => {
  // Arrange
  const paths = ["new-tool.txt"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("a source file renamed into docs still runs journeys", () => {
  // Arrange
  const paths = ["apps/frontend/src/old.ts", "docs/old.md"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("an empty diff runs journeys", () => {
  // Arrange
  const paths = [];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("scripts under docs run journeys", () => {
  // Arrange
  const paths = ["docs/generate.mjs"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("verification skill changes run journeys", () => {
  // Arrange
  const paths = [".agents/skills/verify-agenteasel/SKILL.md"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("shared contract changes run journeys", () => {
  // Arrange
  const paths = ["packages/contracts/src/index.ts"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("dependency changes run journeys", () => {
  // Arrange
  const paths = ["pnpm-lock.yaml"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("landing source changes run journeys", () => {
  // Arrange
  const paths = ["apps/landing/src/styles.css"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("local selection combines mapped features and modified specs once", () => {
  // Arrange
  const specs = new Set([
    "tests/canvas-viewport.e2e.ts",
    "tests/keyboard-shortcuts.e2e.ts",
    "tests/smoke.e2e.ts",
    "tests/new-name.e2e.ts",
  ]);
  const paths = [
    "apps/frontend/src/components/keyboard-settings.tsx",
    "tests/keyboard-shortcuts.e2e.ts",
    "tests/new-name.e2e.ts",
    "tests/old-name.e2e.ts",
    "docs/testing.md",
  ];

  // Act
  const selected = selectAffectedJourneys(paths, specs);

  // Assert
  assert.deepEqual(selected, [
    "tests/canvas-viewport.e2e.ts",
    "tests/keyboard-shortcuts.e2e.ts",
    "tests/new-name.e2e.ts",
  ]);
});

await test("local selection skips a diff limited to documentation and unit tests", () => {
  // Arrange
  const paths = ["docs/testing.md", "apps/backend/test/flows.test.ts"];

  // Act
  const selected = selectAffectedJourneys(paths, new Set(["tests/smoke.e2e.ts"]));

  // Assert
  assert.deepEqual(selected, []);
});

for (const path of [
  "tests/support/fixture/projects.ts",
  "e2e.config.ts",
  "scripts/dev/seed-flows.ts",
  "apps/backend/test/support/controlled-t3.ts",
  "apps/frontend/src/components/ui/button.tsx",
]) {
  await test(`local selection runs the full suite for ${path}`, () => {
    // Arrange
    const spec = "tests/smoke.e2e.ts";

    // Act
    const selected = selectAffectedJourneys([spec, path], new Set([spec]));

    // Assert
    assert.equal(selected, null);
  });
}

await test("a mapped feature runs the full suite when its spec mapping is stale", () => {
  // Arrange
  const paths = ["apps/frontend/src/components/keyboard-settings.tsx"];

  // Act
  const selected = selectAffectedJourneys(paths, new Set(["tests/canvas-viewport.e2e.ts"]));

  // Assert
  assert.equal(selected, null);
});

await test("phone app changes skip the desktop journeys", () => {
  // Arrange
  const paths = [
    "apps/mobile/src/screens/ConnectScreen.tsx",
    "apps/mobile/ios/NitroUI/LaunchScreen.storyboard",
    "tests/mobile-connect.e2e.ts",
    "tests/support/mobile.ts",
    "tests/support/phone-trust.ts",
    "tests/support/phone-pairing.ts",
    "tests/support/phone-pairing-host.ts",
    "patches/nitro-ui-navigation@0.3.0.patch",
    "docs/testing.md",
  ];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, false);
});

for (const path of [
  "scripts/phone-journeys.mjs",
  "patches/nitro-ui-navigation@0.3.0.patch",
  "tests/support/phone-detail-host.ts",
  "tests/support/phone-fixture.ts",
  "tests/support/phone-host.ts",
  "tests/support/phone-library-seed.ts",
  "tests/support/phone-world.ts",
  "tests/support/stop-on-signal.ts",
]) {
  await test(`phone app change ${path} runs the phone journeys`, () => {
    // Act
    const run = phonePlatforms([path]);

    // Assert
    assert.deepEqual(run, { ios: true, android: true });
    assert.equal(shouldRunUiJourneys([path]), false);
  });
}

for (const path of [
  "apps/mobile/ios/NitroUI/AppDelegate.swift",
  "apps/mobile/Modules/DeviceAccess/ios/ConnectionStore.swift",
  "apps/mobile/Modules/PlatformChrome/Package.swift",
  "apps/mobile/scripts/build-ios-simulator.sh",
  "scripts/phone-ios-stage.sh",
]) {
  await test(`${path} runs iOS alone`, () => {
    // Act
    const platforms = phonePlatforms([path, "docs/release.md"]);

    // Assert
    assert.deepEqual(platforms, { ios: true, android: false });
  });
}

for (const path of [
  "apps/mobile/android/app/src/main/res/values/splash.xml",
  "apps/mobile/Modules/DeviceAccess/android/build.gradle",
  "apps/mobile/scripts/verify-android-apk.sh",
]) {
  await test(`${path} runs Android alone`, () => {
    // Act
    const platforms = phonePlatforms([path, "apps/desktop/src/main.ts"]);

    // Assert
    assert.deepEqual(platforms, { ios: false, android: true });
  });
}

for (const paths of [
  [],
  ["apps/mobile/android/app/build.gradle.kts", "apps/mobile/ios/Simulator.entitlements"],
  ["apps/mobile/android/app/build.gradle.kts", "tests/mobile-new.e2e.ts"],
  ["apps/mobile/Modules/NewModule/src/specs/Device.nitro.ts"],
  ["apps/mobile/something-new"],
]) {
  await test(`mixed or ambiguous changes ${JSON.stringify(paths)} run both platforms`, () => {
    // Act
    const platforms = phonePlatforms(paths);

    // Assert
    assert.deepEqual(platforms, { ios: true, android: true });
  });
}

await test("a patch to a desktop dependency runs the desktop journeys", () => {
  // Arrange
  const paths = ["patches/react-dom@19.3.0.patch"];

  // Act
  const run = shouldRunUiJourneys(paths);

  // Assert
  assert.equal(run, true);
});

await test("desktop and documentation changes skip the phone journeys", () => {
  // Arrange
  const paths = ["apps/frontend/src/main.tsx", "apps/backend/src/server.ts", "docs/testing.md"];

  // Act
  const run = phonePlatforms(paths);

  // Assert
  assert.deepEqual(run, { ios: false, android: false });
});

for (const path of [
  "e2e.config.ts",
  "packages/contracts/src/run-number.ts",
  "packages/domain-validation/src/client-access.ts",
  "tests/support/fixture/remote-access.ts",
  "package.json",
  "pnpm-lock.yaml",
  "scripts/phone-build-cache.mjs",
  ".github/workflows/phone-journeys.yml",
]) {
  await test(`shared input ${path} runs the phone journeys`, () => {
    // Act
    const run = phonePlatforms([path]);

    // Assert
    assert.deepEqual(run, { ios: true, android: true });
  });
}

await test("local selection maps phone app changes to every phone journey", () => {
  // Arrange
  const specs = new Set(["tests/mobile-connect.e2e.ts", "tests/smoke.e2e.ts"]);
  const paths = ["apps/mobile/src/App.tsx", "tests/support/mobile.ts"];

  // Act
  const selected = selectAffectedJourneys(paths, specs);

  // Assert
  assert.deepEqual(selected, ["tests/mobile-connect.e2e.ts"]);
});
