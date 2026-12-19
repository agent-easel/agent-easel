import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { selectIosPhoto } from "../tests/support/mobile.ts";
import { PHONE_PHOTO, putPhotoInPhoneGallery } from "../tests/support/phone-gallery.ts";
import { pairPhoneTo, PhoneHostWorld } from "../tests/support/phone-host.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const SIMULATOR = "SIM-UNDER-TEST";

const phoneJourneysWorkflow = () =>
  parse(readFileSync(join(root, ".github/workflows/phone-journeys.yml"), "utf8"));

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

function runIosStep(xcrun, command, env) {
  const githubEnv = join(xcrun.dir, "github-env");
  writeFileSync(githubEnv, "");
  const result = spawnSync("bash", ["-e", "-c", command], {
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

const runGalleryStepAndReadExportedEnv = (xcrun, importPhoto = true) =>
  runIosStep(xcrun, "bash scripts/phone-ios-stage.sh", {
    IMPORT_PHOTO: String(importPhoto),
    E2E_IOS_DEVICE: SIMULATOR,
  });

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

  const { steps } = phoneJourneysWorkflow().jobs.ios;
  const boot = steps.find((step) => step.name === "Boot the iOS simulator");
  const ready = steps.find((step) => step.name === "Wait for simulator boot");

  // Act
  const exported = runIosStep(xcrun, boot.run, { SIMULATOR_LIST: JSON.stringify({ devices }) });
  runIosStep(xcrun, ready.run, exported);

  // Assert
  assert.deepEqual(xcrun.calls(), [
    "simctl list devices available --json",
    `simctl boot ${SIMULATOR}`,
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
    xcrun.calls().filter((call) => call.startsWith("simctl addmedia")),
    [`simctl addmedia ${SIMULATOR} ${photo}`],
    "only the job's step imported the expected photo",
  );
});

await test("shards without New Run install the app without importing media", (t) => {
  // Arrange
  const xcrun = recordingXcrunOnPath(t);

  // Act
  const exported = runGalleryStepAndReadExportedEnv(xcrun, false);

  // Assert
  assert.deepEqual(exported, {});
  assert.equal(xcrun.calls().length, 1);
  assert.match(xcrun.calls()[0], /^simctl install SIM-UNDER-TEST /);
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
  assert.equal(uploadStep.if, "${{ !inputs.warm-cache }}");
  assert.equal(buildJob.outputs?.["artifact-id"], "${{ steps.upload.outputs.artifact-id }}");

  assert.equal(runJob.needs, "ios-build");
  assert.equal(runJob["runs-on"], "macos-15");
  assert.equal(runJob.env.DEVELOPER_DIR, "/Applications/Xcode_26.3.app/Contents/Developer");
  assert.equal(buildJob.env.DEVELOPER_DIR, undefined);
  assert.ok(downloadStep, "the ios job downloads the simulator app");
  assert.equal(downloadStep.with?.["artifact-ids"], "${{ needs.ios-build.outputs.artifact-id }}");
  assert.equal(downloadStep.with?.name, undefined);
  assert.doesNotMatch(JSON.stringify(downloadStep.with ?? {}), /github\.run_attempt/);
  assert.ok(runStepNames.includes("Unpack the simulator app"));

  const prepareIndex = runStepNames.indexOf("Prepare the iOS automation runner");
  const warmupIndex = runStepNames.indexOf("Warm up the iOS simulator app");
  const journeysIndex = runStepNames.indexOf("Check phone journeys on iOS");
  const booted = runStepNames.indexOf("Wait for simulator boot");
  const install = runJob.steps.findIndex((step) => step.run === "pnpm install --frozen-lockfile");
  const boot = runStepNames.indexOf("Boot the iOS simulator");
  const setup = runJob.steps.findIndex((step) => step.uses?.startsWith("actions/setup-node@"));
  const download = runJob.steps.indexOf(downloadStep);
  assert.ok(
    setup >= 0 && setup < install && install < boot && boot < download && download < booted,
  );
  assert.ok(prepareIndex > booted);
  assert.match(runJob.steps[booted].run, /simctl bootstatus/);
  assert.ok(warmupIndex > prepareIndex, "the simulator warm-up runs after runner preparation");
  assert.ok(warmupIndex < journeysIndex, "the simulator warm-up runs before the iOS journeys");
});

async function importsWhenCiExported(t, describeExport) {
  const xcrun = recordingXcrunOnPath(t);
  const photo = photoAsPhoneDetailHostWritesIt(xcrun.dir);
  const { E2E_IOS_GALLERY_PHOTO: exported } = runGalleryStepAndReadExportedEnv(xcrun);
  const before = xcrun.calls().length;
  withEnv(t, { PATH: xcrun.path, E2E_IOS_GALLERY_PHOTO: describeExport(exported) });
  await putPhotoInPhoneGallery("ios", SIMULATOR, photo);
  return { calls: xcrun.calls().slice(before), photo };
}

await test("the iOS journey imports the photo when the job put it in another simulator", async (t) => {
  // Arrange
  const otherSimulator = (exported) => exported.replace(SIMULATOR, "OTHER-SIM");

  // Act
  const { calls, photo } = await importsWhenCiExported(t, otherSimulator);

  // Assert
  assert.deepEqual(calls, [`simctl addmedia ${SIMULATOR} ${photo}`]);
});

await test("the iOS journey imports the photo when the job put another photo in its simulator", async (t) => {
  // Arrange
  const otherPhoto = () => `${SIMULATOR}:${"0".repeat(64)}`;

  // Act
  const { calls, photo } = await importsWhenCiExported(t, otherPhoto);

  // Assert
  assert.deepEqual(calls, [`simctl addmedia ${SIMULATOR} ${photo}`]);
});

await test("the iOS journey imports the photo when no job put it in the gallery", async (t) => {
  // Arrange
  const nothingExported = () => "";

  // Act
  const { calls, photo } = await importsWhenCiExported(t, nothingExported);

  // Assert
  assert.deepEqual(calls, [`simctl addmedia ${SIMULATOR} ${photo}`]);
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

function photoPicker({ opensAfter, picker = true, photo = true, code = "LOCATOR_NOT_FOUND" }) {
  let taps = 0;
  const thumbnail = fakeLocator(photo);
  thumbnail.tap = async () => {
    taps += 1;
  };
  const sheet = fakeLocator(false);
  sheet.waitFor = async () => {
    if (taps < opensAfter) throw Object.assign(new Error("Cannot see New Run"), { code });
  };
  return {
    taps: () => taps,
    screen: {
      getByRole: () => thumbnail,
      getByTestId: (id) => fakeLocator(id === "Photos" && picker),
      getByText: (text) => {
        assert.equal(text, "New Run");
        return sheet;
      },
    },
  };
}

for (const opensAfter of [1, 2]) {
  await test(`iOS stops selecting the photo once New Run returns after ${opensAfter} tap(s)`, async () => {
    // Arrange
    const { screen, taps } = photoPicker({ opensAfter });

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
    state: { picker: false },
    expectedTaps: 1,
  },
  { scenario: "the photo disappeared", state: { photo: false }, expectedTaps: 1 },
  { scenario: "the automation engine failed", state: { code: "ENGINE_FAILURE" }, expectedTaps: 1 },
]) {
  await test(`iOS photo selection fails when ${scenario}`, async () => {
    // Arrange
    const { screen, taps } = photoPicker({ opensAfter: 3, ...state });

    // Act
    const result = selectIosPhoto(screen);

    // Assert
    await assert.rejects(result, { code: state.code ?? "LOCATOR_NOT_FOUND" });
    assert.equal(taps(), expectedTaps);
  });
}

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
