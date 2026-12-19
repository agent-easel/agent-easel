import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { openPhoneSubflow, selectIosPhoto } from "../tests/support/mobile.ts";
import { PHONE_PHOTO, putPhotoInPhoneGallery } from "../tests/support/phone-gallery.ts";
import { pairPhoneTo, PhoneHostWorld } from "../tests/support/phone-host.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const SIMULATOR = "SIM-UNDER-TEST";

const phoneJourneysWorkflow = () =>
  parse(readFileSync(join(root, ".github/workflows/phone-journeys.yml"), "utf8"));

const iosSteps = () => phoneJourneysWorkflow().jobs.ios.steps;

function recordingXcrunOnPath(t) {
  const dir = mkdtempSync(join(tmpdir(), "phone gallery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = join(dir, "xcrun-calls");
  writeFileSync(calls, "");
  writeFileSync(
    join(dir, "xcrun"),
    `#!/bin/sh
echo "$*" >> "${calls}"
if [ "$*" = "simctl list devices available --json" ]; then
  printf '%s\\n' "$SIMULATOR_LIST"
fi
`,
  );
  chmodSync(join(dir, "xcrun"), 0o755);
  return {
    dir,
    path: `${dir}:${process.env.PATH}`,
    calls: () => readFileSync(calls, "utf8").split("\n").filter(Boolean),
  };
}

function withEnv(t, values) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function photoAsPhoneDetailHostWritesIt(dir) {
  const path = join(dir, "phone-photo.png");
  writeFileSync(path, PHONE_PHOTO);
  return path;
}

function runIosStep(xcrun, name, env) {
  const step = iosSteps().find((candidate) => candidate.name === name);
  assert.ok(step, `the iOS job has a step named ${name}`);
  const githubEnv = join(xcrun.dir, "github-env");
  writeFileSync(githubEnv, "");
  const result = spawnSync("bash", ["-e", "-c", step.run], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: xcrun.path,
      ...env,
      GITHUB_ENV: githubEnv,
      RUNNER_TEMP: xcrun.dir,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  return Object.fromEntries(
    readFileSync(githubEnv, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(/=(.*)/s).slice(0, 2)),
  );
}

const runGalleryStepAndReadExportedEnv = (xcrun) =>
  runIosStep(xcrun, "Put the New Run photo in the iOS gallery", { E2E_IOS_DEVICE: SIMULATOR });

await test("the iOS job boots and exports the iPhone 17 Pro on iOS 26.2 among multiple runtimes", (t) => {
  // Arrange
  const xcrun = recordingXcrunOnPath(t);
  const devices = {
    "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [{ name: "iPhone 16 Pro", udid: "DEFAULT" }],
    "com.apple.CoreSimulator.SimRuntime.iOS-26-5": [{ name: "iPhone 17 Pro", udid: "NEWER" }],
    "com.apple.CoreSimulator.SimRuntime.iOS-26-2": [
      { name: "iPhone 17", udid: "OTHER" },
      { name: "iPhone 17 Pro", udid: SIMULATOR },
    ],
  };

  // Act
  const exported = runIosStep(xcrun, "Boot the iOS simulator", {
    SIMULATOR_LIST: JSON.stringify({ devices }),
  });

  // Assert
  assert.deepEqual(xcrun.calls(), [
    "simctl list devices available --json",
    `simctl bootstatus ${SIMULATOR} -b`,
  ]);
  assert.equal(exported.E2E_IOS_DEVICE, SIMULATOR);
});

await test("the iOS journey reuses the photo the job put in its simulator's gallery instead of importing it again", async (t) => {
  // Arrange
  const xcrun = recordingXcrunOnPath(t);
  const photo = photoAsPhoneDetailHostWritesIt(xcrun.dir);
  const exported = runGalleryStepAndReadExportedEnv(xcrun);
  withEnv(t, { ...exported, PATH: xcrun.path });

  // Act
  await putPhotoInPhoneGallery("ios", SIMULATOR, photo);

  // Assert
  assert.deepEqual(
    xcrun.calls(),
    [`simctl addmedia ${SIMULATOR} ${photo}`],
    "only the job's step imported the expected photo",
  );
});

await test("the gallery step runs between the simulator boot and the iOS journeys", () => {
  // Arrange
  const names = iosSteps().map((step) => step.name);

  // Act
  const boot = names.indexOf("Boot the iOS simulator");
  const gallery = names.indexOf("Put the New Run photo in the iOS gallery");

  // Assert
  assert.ok(boot >= 0, "the ios job boots the simulator");
  assert.ok(gallery > boot);
  assert.ok(gallery < names.indexOf("Check phone journeys on iOS"));
});

await test("the iOS build stays on xcode-27 without booting a simulator and the iOS journeys run on macos-15", () => {
  // Arrange
  const { jobs } = phoneJourneysWorkflow();
  const buildJob = jobs["ios-build"];
  const runJob = jobs.ios;

  // Act
  const buildCommands = buildJob?.steps.map((step) => step.run ?? "").join("\n") ?? "";
  const uploadStep = buildJob?.steps.find((step) => step.name === "Upload the simulator app");
  const downloadStep = runJob.steps.find((step) => step.name === "Download the simulator app");
  const runStepNames = runJob.steps.map((step) => step.name);

  // Assert
  assert.ok(buildJob, "phone-journeys.yml defines an ios-build job");
  assert.equal(buildJob.if, "inputs.ios");
  assert.equal(buildJob["runs-on"], "xcode-27");
  assert.doesNotMatch(buildCommands, /\bsimctl\b/);
  assert.match(buildCommands, /COPYFILE_DISABLE=1 tar -czf/);
  assert.equal(uploadStep?.id, "upload");
  assert.equal(buildJob.outputs?.["artifact-id"], "${{ steps.upload.outputs.artifact-id }}");

  assert.equal(runJob.needs, "ios-build");
  assert.equal(runJob["runs-on"], "macos-15");
  assert.equal(runJob.env.DEVELOPER_DIR, "/Applications/Xcode_26.3.app/Contents/Developer");
  assert.equal(buildJob.env?.DEVELOPER_DIR, undefined);
  assert.ok(downloadStep, "the ios job downloads the simulator app");
  assert.equal(downloadStep.with?.["artifact-ids"], "${{ needs.ios-build.outputs.artifact-id }}");
  assert.equal(downloadStep.with?.name, undefined);
  assert.doesNotMatch(JSON.stringify(downloadStep.with ?? {}), /github\.run_attempt/);
  assert.ok(runStepNames.includes("Unpack the simulator app"));

  const prepareIndex = runStepNames.indexOf("Prepare the iOS automation runner");
  const warmupIndex = runStepNames.indexOf("Warm up the iOS simulator app");
  const journeysIndex = runStepNames.indexOf("Check phone journeys on iOS");
  assert.ok(prepareIndex > runStepNames.indexOf("Put the New Run photo in the iOS gallery"));
  assert.ok(warmupIndex > prepareIndex, "the simulator warm-up runs after runner preparation");
  assert.ok(warmupIndex < journeysIndex, "the simulator warm-up runs before the iOS journeys");
});

async function importsWhenCiExported(t, describeExport) {
  const xcrun = recordingXcrunOnPath(t);
  const photo = photoAsPhoneDetailHostWritesIt(xcrun.dir);
  const { E2E_IOS_GALLERY_PHOTO: exported } = runGalleryStepAndReadExportedEnv(xcrun);
  withEnv(t, { PATH: xcrun.path, E2E_IOS_GALLERY_PHOTO: describeExport(exported) });
  await putPhotoInPhoneGallery("ios", SIMULATOR, photo);
  return { calls: xcrun.calls(), photo };
}

await test("the iOS journey imports the photo when the job put it in another simulator", async (t) => {
  // Arrange
  const otherSimulator = (exported) => exported.replace(SIMULATOR, "OTHER-SIM");

  // Act
  const { calls, photo } = await importsWhenCiExported(t, otherSimulator);

  // Assert
  assert.deepEqual(calls.slice(1), [`simctl addmedia ${SIMULATOR} ${photo}`]);
});

await test("the iOS journey imports the photo when the job put another photo in its simulator", async (t) => {
  // Arrange
  const otherPhoto = () => `${SIMULATOR}:${"0".repeat(64)}`;

  // Act
  const { calls, photo } = await importsWhenCiExported(t, otherPhoto);

  // Assert
  assert.deepEqual(calls.slice(1), [`simctl addmedia ${SIMULATOR} ${photo}`]);
});

await test("the iOS journey imports the photo when no job put it in the gallery", async (t) => {
  // Arrange
  const nothingExported = () => "";

  // Act
  const { calls, photo } = await importsWhenCiExported(t, nothingExported);

  // Assert
  assert.deepEqual(calls.slice(1), [`simctl addmedia ${SIMULATOR} ${photo}`]);
});

function fakeLocator(visible) {
  const locator = {
    or: () => locator,
    first: () => locator,
    waitFor: async () => undefined,
    isVisible: async () => visible,
  };
  return locator;
}

function iosTransition({
  opensAfter,
  from = "Photos",
  to = "New Run",
  controlVisible = true,
  code = "LOCATOR_NOT_FOUND",
}) {
  let taps = 0;
  const control = fakeLocator(controlVisible);
  control.tap = async () => {
    taps += 1;
  };
  const destination = fakeLocator(false);
  destination.waitFor = async () => {
    if (taps < opensAfter) throw Object.assign(new Error("Cannot see " + to), { code });
  };
  return {
    taps: () => taps,
    screen: {
      getByRole: () => control,
      getByTestId: (id) => fakeLocator(id === from),
      getByText: (text) => {
        if (text === "Security panel") return control;
        assert.equal(text, to);
        return destination;
      },
    },
  };
}

for (const opensAfter of [1, 2]) {
  await test(`iOS stops selecting the photo once New Run returns after ${opensAfter} tap(s)`, async () => {
    // Arrange
    const { screen, taps } = iosTransition({ opensAfter });

    // Act
    await selectIosPhoto(screen);

    // Assert
    assert.equal(taps(), opensAfter);
  });
}

for (const { scenario, state, expectedTaps } of [
  { scenario: "the picker never closes", state: {}, expectedTaps: 2 },
  {
    scenario: "the picker closed without returning to New Run",
    state: { from: "Other" },
    expectedTaps: 1,
  },
  { scenario: "the photo disappeared", state: { controlVisible: false }, expectedTaps: 1 },
  { scenario: "the automation engine failed", state: { code: "ENGINE_FAILURE" }, expectedTaps: 1 },
]) {
  await test(`iOS photo selection fails when ${scenario}`, async () => {
    // Arrange
    const { screen, taps } = iosTransition({ opensAfter: 3, ...state });

    // Act
    const result = selectIosPhoto(screen);

    // Assert
    await assert.rejects(result, { code: state.code ?? "LOCATOR_NOT_FOUND" });
    assert.equal(taps(), expectedTaps);
  });
}

await test("iOS opens the Subflow after a tap leaves the Run and its row unchanged", async () => {
  // Arrange
  const { screen, taps } = iosTransition({ from: "Run", to: "SUBFLOW", opensAfter: 2 });

  // Act
  await openPhoneSubflow("ios", screen, "Security panel");

  // Assert
  assert.equal(taps(), 2);
});

await test("iOS never taps the Subflow title again after leaving the Run", async () => {
  // Arrange
  const { screen, taps } = iosTransition({ from: "Subflow", to: "SUBFLOW", opensAfter: 2 });

  // Act
  const result = openPhoneSubflow("ios", screen, "Security panel");

  // Assert
  await assert.rejects(result, { code: "LOCATOR_NOT_FOUND" });
  assert.equal(taps(), 1);
});

async function startFakePhoneHost(t) {
  const clients = [];
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    res.setHeader("content-type", "application/json");
    if (req.method === "POST" && url === "/api/host/phone-pairing") {
      res.end(JSON.stringify({ ok: true, value: { payload: "agenteasel://pair?token=test" } }));
      return;
    }
    if (req.method === "GET" && url === "/api/host/clients") {
      res.end(JSON.stringify({ ok: true, value: clients }));
      return;
    }
    const decision = /^\/api\/host\/clients\/([^/]+)\/(approve|deny)$/.exec(url);
    if (req.method === "POST" && decision) {
      const client = clients.find((entry) => entry.id === decision[1]);
      if (!client) {
        res.end(JSON.stringify({ ok: false, error: { message: "Client not found" } }));
        return;
      }
      client.status = decision[2] === "approve" ? "approved" : "denied";
      res.end(JSON.stringify({ ok: true, value: client }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false, error: { message: `Unexpected ${req.method} ${url}` } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = server.address();
  return {
    clients,
    world: new PhoneHostWorld({ hostPort: address.port, controlPort: 0 }),
  };
}

await test("a failing openPairingLink that created a pending phone cleans up so the next pairing sees one pending phone", async (t) => {
  // Arrange
  const { clients, world } = await startFakePhoneHost(t);
  const app = { open: async () => undefined };
  const screen = {
    getByText: (matcher) => fakeLocator(!(matcher instanceof RegExp)),
  };
  const openFailure = new Error("openPairingLink timed out while Checking the server…");

  // Act
  await assert.rejects(
    () =>
      pairPhoneTo(world, app, "ios", screen, async () => {
        clients.push({ id: "phone-1", kind: "phone", status: "pending" });
        throw openFailure;
      }),
    (error) => error === openFailure,
  );

  // Assert
  assert.deepEqual(
    clients.filter((client) => client.status === "pending"),
    [],
    "the failed openPairingLink attempt denied its pending phone",
  );

  await pairPhoneTo(world, app, "ios", screen, async () => {
    clients.push({ id: "phone-2", kind: "phone", status: "pending" });
  });
  assert.deepEqual(
    clients.map((client) => [client.id, client.status]),
    [
      ["phone-1", "denied"],
      ["phone-2", "approved"],
    ],
  );
});
