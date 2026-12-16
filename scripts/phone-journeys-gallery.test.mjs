import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { PHONE_PHOTO, putPhotoInPhoneGallery } from "../tests/support/phone-gallery.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const SIMULATOR = "SIM-UNDER-TEST";

const iosSteps = () =>
  parse(readFileSync(join(root, ".github/workflows/phone-journeys.yml"), "utf8")).jobs.ios.steps;

function recordingXcrunOnPath(t) {
  const dir = mkdtempSync(join(tmpdir(), "phone-gallery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = join(dir, "xcrun-calls");
  writeFileSync(calls, "");
  writeFileSync(join(dir, "xcrun"), `#!/bin/sh\necho "$*" >> "${calls}"\n`);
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

function runGalleryStepAndReadExportedEnv(xcrun) {
  const step = iosSteps().find(
    (candidate) => candidate.name === "Put the New Run photo in the iOS gallery",
  );
  assert.ok(step, "the iOS job has a step that puts the New Run photo in the gallery");
  const githubEnv = join(xcrun.dir, "github-env");
  writeFileSync(githubEnv, "");
  const result = spawnSync("bash", ["-e", "-c", step.run], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: xcrun.path,
      E2E_IOS_DEVICE: SIMULATOR,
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

await test("the iOS journey reuses the photo the job put in its simulator's gallery instead of importing it again", async (t) => {
  // Arrange
  const xcrun = recordingXcrunOnPath(t);
  const photo = photoAsPhoneDetailHostWritesIt(xcrun.dir);
  const exported = runGalleryStepAndReadExportedEnv(xcrun);
  withEnv(t, { ...exported, PATH: xcrun.path });

  // Act
  await putPhotoInPhoneGallery("ios", SIMULATOR, photo);

  // Assert
  assert.equal(xcrun.calls().length, 1, "only the job's step ran simctl addmedia");
  assert.match(xcrun.calls()[0], new RegExp(`^simctl addmedia ${SIMULATOR} \\S+\\.png$`));
});

await test("the gallery step runs between the simulator boot and the iOS journeys", () => {
  // Arrange
  const names = iosSteps().map((step) => step.name);

  // Act
  const gallery = names.indexOf("Put the New Run photo in the iOS gallery");

  // Assert
  assert.ok(gallery > names.indexOf("Boot the iPhone 18 Pro simulator"));
  assert.ok(gallery < names.indexOf("Check phone journeys on iOS"));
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
