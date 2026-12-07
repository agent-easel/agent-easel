import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import type { Screen } from "e2e";
import { expect } from "e2e";
import { test as device, type Device } from "@e2e-dev/mobile";

export const reinstallPhone = async (device: Device, platform: string) => {
  try {
    await device.installApp(undefined, { reinstall: true });
  } catch (error) {
    if (
      platform !== "ios" ||
      !(error instanceof Error) ||
      !/xcrun timed out after \d+ms/.test(error.message)
    ) {
      throw error;
    }
    await device.installApp(undefined, { reinstall: true });
  }
};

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
  execFileSync("adb", ["-s", deviceId, ...args], { stdio: "ignore" });

const PROMPT_PLACEHOLDER = "Describe what the Run should do…";

export const promptField = (screen: Screen) =>
  screen
    .getByRole("textbox", { name: PROMPT_PLACEHOLDER })
    .or(screen.getByPlaceholder(PROMPT_PLACEHOLDER))
    .first();

export const putPhotoInPhoneGallery = (platform: string, deviceId: string, photoPath: string) => {
  if (platform === "ios") {
    execFileSync("xcrun", ["simctl", "addmedia", deviceId, photoPath], { stdio: "ignore" });
    return;
  }
  const onDevice = `/sdcard/DCIM/${basename(photoPath)}`;
  adb(deviceId, ["push", photoPath, onDevice]);
  adb(deviceId, [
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
