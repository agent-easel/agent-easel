import { execFile } from "node:child_process";
import { basename } from "node:path";
import { promisify } from "node:util";
import type { App, Screen } from "e2e";
import { expect } from "e2e";
import { test as device, type Device } from "@e2e-dev/mobile";

const execFileAsync = promisify(execFile);
const XCRUN_TIMEOUT = /xcrun timed out after \d+ms/;
const XCRUN_RETRY_PAUSE_MS = 1_000;
const XCRUN_MAX_RETRIES = 2;

const waitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const retryIosXcrunTimeout = async <A>(
  platform: string,
  run: () => Promise<A>,
): Promise<A> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (
        platform !== "ios" ||
        attempt >= XCRUN_MAX_RETRIES ||
        !(error instanceof Error) ||
        !XCRUN_TIMEOUT.test(error.message)
      ) {
        throw error;
      }
      await waitMs(XCRUN_RETRY_PAUSE_MS);
    }
  }
};

export const reinstallPhone = (device: Device, platform: string) =>
  retryIosXcrunTimeout(platform, () => device.installApp(undefined, { reinstall: true }));

export const openPhoneApp = (app: App, platform: string) =>
  retryIosXcrunTimeout(platform, () => app.open());

export const closePhoneApp = (device: Device, platform: string) =>
  retryIosXcrunTimeout(platform, () => device.closeApp());

export const test = device.extend<{ freshPhone: void }, { androidBuild: void }>({
  androidBuild: [
    async ({ device, platform }, use) => {
      if (platform === "android") await device.installApp();
      await use();
    },
    { scope: "worker", auto: true },
  ],
  freshPhone: [
    async ({ device, platform }, use) => {
      await reinstallPhone(device, platform);
      await use();
    },
    { auto: true },
  ],
});

export const phoneOnly = { platforms: ["ios", "android"] };

const detailProgressSegment = (screen: Screen) =>
  screen
    .getByRole("tab", { name: "Progress" })
    .or(screen.getByRole("radio", { name: "Progress" }))
    .first();

export const revealPhoneText = async (
  screen: Screen,
  text: string | RegExp,
  direction: "up" | "down" = "down",
) => {
  const locator = screen.getByText(text).first();
  await screen.scrollUntilVisible(locator, { direction, timeout: 30_000 });
  return locator;
};

export const openRunRow = async (
  screen: Screen,
  title: string,
  direction: "up" | "down" = "down",
) => {
  const row = await revealPhoneText(screen, title, direction);
  const progress = detailProgressSegment(screen);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await row.tap().catch(() => screen.swipe({ direction: "up", momentum: "slow" }));
    const opened = await progress.waitFor({ timeout: 8_000 }).then(
      () => true,
      () => false,
    );
    if (opened) return;
  }
  throw new Error(`Tapping the Run ${title} never opened its detail on the phone.`);
};

export const detailSegment = (platform: string, screen: Screen, name: string) =>
  screen.getByRole(platform === "ios" ? "tab" : "radio", { name });

export const backFromDetail = async (screen: Screen) => {
  const control = screen
    .getByTestId("BackButton")
    .or(screen.getByRole("button", { name: "Back" }))
    .first();
  await control.tap();
  await expect(detailProgressSegment(screen)).toBeVisible({ timeout: 30_000 });
};

const adb = (deviceId: string, args: readonly string[]) =>
  execFileAsync("adb", ["-s", deviceId, ...args]);

const PROMPT_PLACEHOLDER = "Describe what the Run should do…";

export const promptField = (screen: Screen) =>
  screen
    .getByRole("textbox", { name: PROMPT_PLACEHOLDER })
    .or(screen.getByPlaceholder(PROMPT_PLACEHOLDER))
    .first();

export const putPhotoInPhoneGallery = async (
  platform: string,
  deviceId: string,
  photoPath: string,
) => {
  if (platform === "ios") {
    await execFileAsync("xcrun", ["simctl", "addmedia", deviceId, photoPath]);
    return;
  }
  const onDevice = `/sdcard/DCIM/${basename(photoPath)}`;
  await adb(deviceId, ["push", photoPath, onDevice]);
  await adb(deviceId, [
    "shell",
    "am",
    "broadcast",
    "-a",
    "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
    "-d",
    `file://${onDevice}`,
  ]);
};

export const openPhoneList = async (screen: Screen) => {
  const tab = screen.getByRole("tab", { name: "Inbox" }).or(screen.getByText("Inbox")).first();
  await tab.tap();
  const startsAList = screen
    .getByText("+ New Run")
    .or(screen.getByRole("button", { name: "New Run" }))
    .first();
  await expect(startsAList).toBeVisible({ timeout: 15_000 });
};

export const openNewRunSheet = async (platform: string, screen: Screen) => {
  const control =
    platform === "ios"
      ? screen.getByRole("button", { name: "New Run" })
      : screen.getByText("+ New Run");
  await control.first().tap();
  await expect(screen.getByText("FLOW")).toBeVisible({ timeout: 15_000 });
};

export const addPhotoToNewRunSheet = async (platform: string, screen: Screen) => {
  await (await revealPhoneText(screen, /^Add image/)).tap();
  const photo =
    platform === "ios"
      ? screen.getByRole("image", { name: /^Photo, / }).first()
      : screen.getByText(/Photo taken on/).first();
  await photo.tap();
  if (platform === "android") {
    const done = screen.getByRole("button", { name: "Done" }).or(screen.getByText("Done")).first();
    await done
      .or(screen.getByText("New Run", { exact: true }))
      .first()
      .waitFor();
    if (await done.isVisible()) await done.tap();
  }
  await expect(await revealPhoneText(screen, "Add image (1)")).toBeVisible();
};
