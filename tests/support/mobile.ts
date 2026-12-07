import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import type { Screen } from "e2e";
import { expect } from "e2e";
import { test as device } from "@e2e-dev/mobile";

export const test = device.extend<object, { phoneBuild: void }>({
  phoneBuild: [
    async ({ device, platform }, use) => {
      if (platform === "android") await device.installApp();
      await device.installApp(undefined, { reinstall: true });
      await use();
    },
    { scope: "worker", auto: true },
  ],
});

export const phoneOnly = { platforms: ["ios", "android"] };

const detailProgressSegment = (screen: Screen) =>
  screen
    .getByRole("tab", { name: "Progress" })
    .or(screen.getByRole("radio", { name: "Progress" }))
    .first();

export const openRunRow = async (screen: Screen, title: string) => {
  const row = screen.getByText(title).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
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

export const revealInSheet = async (screen: Screen, target: string | RegExp) => {
  const locator = screen.getByText(target).first();
  await screen.scrollUntilVisible(locator, { direction: "down", timeout: 15_000 });
  return locator;
};

export const addPhotoToNewRunSheet = async (platform: string, screen: Screen) => {
  await (await revealInSheet(screen, /^Add image/)).tap();
  const photo =
    platform === "ios"
      ? screen.getByRole("image", { name: /^Photo, / }).first()
      : screen.getByText(/Photo taken on/).first();
  await photo.tap();
  if (platform === "ios") return;
  await screen.getByRole("button", { name: "Done" }).or(screen.getByText("Done")).first().tap();
};
