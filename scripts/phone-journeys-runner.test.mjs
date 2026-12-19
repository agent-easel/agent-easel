import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const workflow = new URL("../.github/workflows/phone-journeys.yml", import.meta.url);
const { jobs } = parse(readFileSync(workflow, "utf8"));
const prepare = jobs.ios.steps.find((step) => step.name === "Prepare the iOS automation runner");
const device = { identifier: "target", simulator: true, available: true };
const missingDestination = {
  details: {
    reason: "IOS_RUNNER_CONNECT_TIMEOUT",
    runnerConnectFailureReason: "xcodebuild_exited_early",
    dispatched: "no",
    xcodebuild: {
      exitCode: 70,
      stderr:
        "xcodebuild: error: Unable to find a device matching the provided destination specifier:",
    },
  },
};

function runPreparation(t, { devices = [[device]], errors = [], stageExit = 0 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "phone runner-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "scripts"));
  copyFileSync(
    new URL("./phone-ios-runner.sh", import.meta.url),
    join(dir, "scripts/phone-ios-runner.sh"),
  );
  writeFileSync(join(dir, "scripts/phone-ios-stage.sh"), `exit ${stageExit}\n`);
  writeFileSync(join(dir, "calls"), "");
  writeFileSync(join(dir, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const stub = `#!/usr/bin/env node
    const { appendFileSync, readFileSync } = require("node:fs");
    const args = process.argv.slice(2);
    const command = args.slice(0, 2).join(" ");
    const count = readFileSync("calls", "utf8").split(command).length - 1;
    const target = args.includes("--udid") ? " " + args[args.indexOf("--udid") + 1] : "";
    appendFileSync("calls", command + target + "\\n");
    if (command === "xcdevice list") {
      const devices = ${JSON.stringify(devices)};
      console.log(JSON.stringify(devices[count] ?? devices.at(-1)));
    } else {
      const error = ${JSON.stringify(errors)}[count];
      console.log(JSON.stringify({ success: !error, error }));
      process.exitCode = error ? 1 : 0;
    }`;
  const cli = join(dir, "agent-device.cjs");
  writeFileSync(join(dir, "xcrun"), stub, { mode: 0o755 });
  writeFileSync(cli, stub);
  const result = spawnSync("bash", ["-e", "-c", prepare.run], {
    cwd: dir,
    encoding: "utf8",
    timeout: 10_000,
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      AGENT_DEVICE_CLI: cli,
      E2E_IOS_DEVICE: device.identifier,
    },
  });
  assert.ifError(result.error);
  const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
  const report = (attempt) =>
    JSON.parse(readFileSync(join(dir, ".e2e/ci", `ios-prepare-${attempt}.json`), "utf8"));
  return { ...result, calls, report };
}

await test("a failed simulator install or photo import fails preparation", (t) => {
  // Act
  const result = runPreparation(t, { stageExit: 12 });

  // Assert
  assert.equal(result.status, 12);
});

await test("the iOS job allows both preparation attempts and the full journey suite", () => {
  // Arrange
  const discoverySeconds = 12 * 5 + 11 * 10;
  const attemptSeconds = discoverySeconds + 600;

  // Act
  const stepMinutes = jobs.ios.steps.reduce((sum, step) => sum + (step["timeout-minutes"] ?? 0), 0);

  // Assert
  assert.ok(prepare["timeout-minutes"] * 60 > 2 * attemptSeconds);
  assert.ok(jobs.ios["timeout-minutes"] > stepMinutes, "allow time for setup and artifact upload");
});

await test("preparation waits for Xcode to list the selected simulator as available", (t) => {
  // Arrange
  const devices = [
    [{ ...device, identifier: "another" }],
    [{ ...device, available: false }],
    [device],
  ];

  // Act
  const result = runPreparation(t, { devices });

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, [
    "xcdevice list",
    "xcdevice list",
    "xcdevice list",
    "prepare ios-runner target",
  ]);
});

for (const error of [
  missingDestination,
  {
    details: {
      reason: "IOS_RUNNER_CONNECT_TIMEOUT",
      runnerConnectFailureReason: "runner_connect_refused",
      dispatched: "no",
    },
  },
  { message: "xcrun timed out after 30000ms" },
]) {
  await test(`preparation rechecks the destination after ${error.message ?? error.details.runnerConnectFailureReason}`, (t) => {
    // Act
    const result = runPreparation(t, { errors: [error] });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.calls, [
      "xcdevice list",
      "prepare ios-runner target",
      "xcdevice list",
      "prepare ios-runner target",
    ]);
  });
}

await test("a permanently absent simulator fails before starting the runner", (t) => {
  // Act
  const result = runPreparation(t, { devices: [[]] });

  // Assert
  assert.equal(result.status, 1);
  assert.ok(result.calls.length > 1);
  assert.ok(result.calls.every((call) => call === "xcdevice list"));
});

await test("a second destination failure fails the job", (t) => {
  // Act
  const result = runPreparation(t, { errors: [missingDestination, missingDestination] });

  // Assert
  assert.equal(result.status, 1);
  assert.equal(result.calls.filter((call) => call === "prepare ios-runner target").length, 2);
  assert.deepEqual(result.report(1).error, missingDestination);
  assert.deepEqual(result.report(2).error, missingDestination);
});

for (const [failure, error] of Object.entries({
  "a build error": {
    details: {
      ...missingDestination.details,
      xcodebuild: { exitCode: 65, stderr: "Build failed" },
    },
  },
  "a command that was already dispatched": {
    details: { ...missingDestination.details, dispatched: "yes" },
  },
  "an xcrun timeout after dispatch": {
    message: "xcrun timed out after 30000ms",
    details: { dispatched: "yes" },
  },
})) {
  await test(`preparation never retries ${failure}`, (t) => {
    // Act
    const result = runPreparation(t, { errors: [error] });

    // Assert
    assert.equal(result.status, 1);
    assert.deepEqual(result.calls, ["xcdevice list", "prepare ios-runner target"]);
  });
}
