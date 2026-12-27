import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EngineError } from "e2e/engine";
import { parse } from "yaml";
import { openPhoneSettings, openPhoneSubflow, selectIosPhoto } from "../tests/support/mobile.ts";
import { PHONE_PHOTO, putPhotoInPhoneGallery } from "../tests/support/phone-gallery.ts";
import { openPhonePairingLink, pairPhoneTo, PhoneHostWorld } from "../tests/support/phone-host.ts";
import { runWorkflowCommand } from "./workflow-command.mjs";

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
[ "$2" != "$FAILING_SIMCTL_COMMAND" ]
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

function runIosStep(xcrun, command, env, output = []) {
  const githubEnv = join(xcrun.dir, "github-env");
  writeFileSync(githubEnv, "");
  const result = runWorkflowCommand(command, {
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
  output.push(result.stdout);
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

await test("the iOS job boots the iPhone 17 Pro on iOS 26.2 and lets it open pairing links unasked", (t) => {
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
    `simctl spawn ${SIMULATOR} defaults write com.apple.launchservices.schemeapproval com.apple.CoreSimulator.CoreSimulatorBridge-->agenteasel app.agenteasel.mobile`,
  ]);
  assert.equal(exported.E2E_IOS_DEVICE, SIMULATOR);
});

await test("the iOS job runs its journeys with a warning when the simulator refuses the link approval", (t) => {
  // Arrange
  const { steps } = phoneJourneysWorkflow().jobs.ios;
  const ready = steps.find((step) => step.name === "Wait for simulator boot");
  const output = [];

  // Act
  runIosStep(
    recordingXcrunOnPath(t),
    ready.run,
    { E2E_IOS_DEVICE: SIMULATOR, FAILING_SIMCTL_COMMAND: "spawn" },
    output,
  );

  // Assert
  assert.match(output.join(""), /^::warning::.*agenteasel:\/\//m);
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
  assert.equal(uploadStep.if, undefined);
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
    isVisible: async () => visible(),
  };
  return locator;
}

const e2eRequire = createRequire(import.meta.resolve("e2e"));
const importE2eCore = (path) =>
  import(pathToFileURL(e2eRequire.resolve(`@e2e-dev/core/lib/${path}`)).href);
const { translateLocatorError } = await importE2eCore("locator/engine");
const { textQuery } = await importE2eCore("locator/expression");

const unansweredWait = () =>
  translateLocatorError(
    new EngineError("OPERATION_TIMEOUT", "the device did not answer", { retryable: false }),
    textQuery("text", "Address"),
  );

function iosTransition({
  opensAfter,
  firstWaitUnanswered = false,
  from = "Photos",
  to = "New Run",
  controlVisible = true,
  code = "LOCATOR_NOT_FOUND",
}) {
  let taps = 0;
  let unanswered = firstWaitUnanswered;
  const control = fakeLocator(() => controlVisible);
  control.tap = async () => {
    taps += 1;
  };
  const destination = fakeLocator(() => false);
  destination.waitFor = async () => {
    if (unanswered) {
      unanswered = false;
      throw unansweredWait();
    }
    if (taps < opensAfter) throw Object.assign(new Error("Cannot see " + to), { code });
  };
  return {
    taps: () => taps,
    screen: {
      getByRole: (_role, { name } = {}) =>
        name === "Progress" ? fakeLocator(() => name === from) : control,
      getByTestId: (id) => fakeLocator(() => id === from && taps < opensAfter),
      getByText: (text) => {
        if (text instanceof RegExp && text.test("Security panel")) return control;
        if (text instanceof RegExp) assert.match(to, text);
        else assert.equal(text, to);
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
  { scenario: "the picker rejected the wait", state: { code: "ACTION_FAILED" }, expectedTaps: 1 },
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

await test("iOS can tap Settings again while still on the Inbox", async () => {
  // Arrange
  const { screen, taps } = iosTransition({ from: "Inbox", to: "Address", opensAfter: 2 });

  // Act
  await openPhoneSettings("ios", screen);

  // Assert
  assert.equal(taps(), 2);
});

for (const { scenario, opensAfter } of [
  { scenario: "does not tap Settings again when it opened", opensAfter: 1 },
  { scenario: "taps Settings again when the Inbox stayed", opensAfter: 2 },
]) {
  await test(`iOS ${scenario} while the simulator answered no screen read`, async () => {
    // Arrange
    const { screen, taps } = iosTransition({
      from: "Inbox",
      to: "Address",
      opensAfter,
      firstWaitUnanswered: true,
    });

    // Act
    await openPhoneSettings("ios", screen);

    // Assert
    assert.equal(taps(), opensAfter);
  });
}

await test("iOS opens the Subflow after a tap leaves the Run and its row unchanged", async () => {
  // Arrange
  const { screen, taps } = iosTransition({ from: "Progress", to: "Visit 1", opensAfter: 2 });

  // Act
  await openPhoneSubflow("ios", screen, "Security panel");

  // Assert
  assert.equal(taps(), 2);
});

await test("iOS never taps the Subflow title again after leaving the Run", async () => {
  // Arrange
  const { screen, taps } = iosTransition({ from: "Subflow", to: "Visit 1", opensAfter: 2 });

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

function pairingScreen(visible, tap, answers = () => true) {
  const locator = (...queries) => {
    const isVisible = () => queries.includes(visible());
    return {
      queries,
      first: () => locator(...queries),
      or: (other) => locator(...queries, ...other.queries),
      isVisible: async () => isVisible(),
      tap,
      waitFor: async ({ state } = {}) => {
        if (!answers(queries)) throw unansweredWait();
        if (isVisible() === (state === "hidden"))
          throw Object.assign(new Error("not visible"), { code: "LOCATOR_NOT_FOUND" });
      },
    };
  };
  return { getByText: (text) => locator(text), getByRole: (_, { name }) => locator(name) };
}

async function confirmPairing(
  t,
  { afterOpen, pending = false, delivered = false, approvalWaitUnanswered = false },
) {
  const { clients, world } = await startFakePhoneHost(t);
  const links = [];
  let visible = "Connect to AgentEasel";
  let unanswered = approvalWaitUnanswered;
  const request = () => clients.push({ id: "phone", kind: "phone", status: "pending" });
  const screen = pairingScreen(
    () => (clients[0]?.status === "approved" ? "Inbox" : visible),
    async () => {
      visible = afterOpen;
      if (pending) request();
    },
    (queries) => {
      if (!unanswered || visible !== afterOpen || !queries.includes("Waiting for approval…"))
        return true;
      unanswered = false;
      return false;
    },
  );
  const device = {
    openLink: async (link) => {
      links.push(link);
      visible = "Open";
      if (links.length === 2 && delivered) {
        request();
        visible = "Waiting for approval…";
      }
    },
  };
  const pair = () =>
    pairPhoneTo(world, { open: async () => {} }, "ios", screen, (link) =>
      openPhonePairingLink(device, "ios", screen, link),
    );
  return { pair, links, clients };
}

await test("a dismissed iOS Open prompt can leave Connect idle without delivering the link", async (t) => {
  // Arrange
  const { pair, links, clients } = await confirmPairing(t, {
    afterOpen: "Connect to AgentEasel",
    delivered: true,
  });

  // Act
  await pair();

  // Assert
  assert.deepEqual(links, [links[0], links[0]]);
  assert.deepEqual(
    clients.map((client) => client.status),
    ["approved"],
  );
});

await test("iOS pairing continues when the simulator answers no screen read after Open", async (t) => {
  // Arrange
  const { pair, links, clients } = await confirmPairing(t, {
    afterOpen: "Waiting for approval…",
    pending: true,
    approvalWaitUnanswered: true,
  });

  // Act
  await pair();

  // Assert
  assert.equal(links.length, 1);
  assert.deepEqual(
    clients.map((client) => client.status),
    ["approved"],
  );
});

for (const { scenario, state, opens, statuses } of [
  {
    scenario: "the phone is checking the server",
    state: { afterOpen: "Checking the server…" },
    opens: 1,
    statuses: [],
  },
  {
    scenario: "the server has a pending request",
    state: { afterOpen: "Connect to AgentEasel", pending: true },
    opens: 1,
    statuses: ["denied"],
  },
  {
    scenario: "the second link was also lost",
    state: { afterOpen: "Connect to AgentEasel" },
    opens: 2,
    statuses: [],
  },
]) {
  await test(`iOS stops opening links when ${scenario}`, async (t) => {
    // Arrange
    const { pair, links, clients } = await confirmPairing(t, state);

    // Act
    const result = pair();

    // Assert
    await assert.rejects(result, { code: "LOCATOR_NOT_FOUND" });
    assert.equal(links.length, opens);
    assert.deepEqual(
      clients.map((client) => client.status),
      statuses,
    );
  });
}

function slowSimulator() {
  let count = 0;
  const openLink = async () => {
    count += 1;
    throw Object.assign(
      new Error("device.openLink failed: xcrun simctl openurl did not answer within 20000ms."),
      { code: "ENGINE_FAILURE" },
    );
  };
  return { device: { openLink }, opens: () => count };
}

await test("an iOS openurl timeout can still deliver the pairing link exactly once", async () => {
  // Arrange
  const { device, opens } = slowSimulator();
  const screen = pairingScreen(() => "Waiting for approval…");

  // Act
  await openPhonePairingLink(device, "ios", screen, "test");

  // Assert
  assert.equal(opens(), 1);
});

await test("an iOS openurl timeout without delivery still fails", async () => {
  // Arrange
  const { device, opens } = slowSimulator();
  const screen = pairingScreen(() => "Connect to AgentEasel");

  // Act
  const result = openPhonePairingLink(device, "ios", screen, "test");

  // Assert
  await assert.rejects(result, { code: "LOCATOR_NOT_FOUND" });
  assert.equal(opens(), 1);
});

await test("an iOS link engine failure outside the openurl timeout still fails", async () => {
  // Arrange
  const error = Object.assign(new Error("device selection failed"), { code: "ENGINE_FAILURE" });
  const device = {
    openLink: async () => {
      throw error;
    },
  };
  const screen = pairingScreen(() => "Waiting for approval…");

  // Act
  const result = openPhonePairingLink(device, "ios", screen, "test");

  // Assert
  await assert.rejects(result, (cause) => cause === error);
});

await test("a failing openPairingLink that created a pending phone cleans up so the next pairing sees one pending phone", async (t) => {
  // Arrange
  const { clients, world } = await startFakePhoneHost(t);
  const app = { open: async () => undefined };
  const screen = {
    getByText: (matcher) => fakeLocator(() => !(matcher instanceof RegExp)),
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
