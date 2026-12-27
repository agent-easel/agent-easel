import type { App, Locator, Screen } from "e2e";
import { expect } from "e2e";
import { test as device, type Device } from "@e2e-dev/mobile";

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

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const rowText = (screen: Screen, text: string) =>
  screen.getByText(new RegExp(`(?:^|, )${literal(text)}(?:, |$)`));

export const revealPhoneText = async (
  screen: Screen,
  text: string | RegExp,
  direction: "up" | "down" = "down",
) => {
  const locator = (
    typeof text === "string" ? rowText(screen, text) : screen.getByText(text)
  ).first();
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

export const openPhoneSubflow = async (platform: string, screen: Screen, title: string) => {
  const row = rowText(screen, title).first();
  if (platform !== "ios") return row.tap();
  await tapIosControl(row, detailProgressSegment(screen), screen.getByText(/^Visit \d/));
};

export const phoneBackButton = (screen: Screen, destination: "Run" | "Runs" | "Library") =>
  screen
    .getByTestId("BackButton")
    .or(screen.getByRole("button", { name: "Back" }))
    .or(screen.getByRole("navigation").getByRole("button", { name: destination, exact: true }))
    .first();

export const backFromDetail = async (screen: Screen) => {
  await phoneBackButton(screen, "Run").tap();
  await expect(detailProgressSegment(screen)).toBeVisible({ timeout: 30_000 });
};

const PROMPT_PLACEHOLDER = "Describe what the Run should do…";

export const promptField = (screen: Screen) =>
  screen
    .getByRole("textbox", { name: PROMPT_PLACEHOLDER })
    .or(screen.getByPlaceholder(PROMPT_PLACEHOLDER))
    .first();

export const phoneTab = (screen: Screen, name: string) =>
  screen
    .getByRole("tab", { name })
    .or(screen.getByRole("tablist", { name: "Tab Bar" }).getByRole("button", { name }))
    .first();

export const openPhoneList = async (screen: Screen) => {
  const tab = phoneTab(screen, "Inbox").or(screen.getByText("Inbox")).first();
  await tab.tap();
  await expect(newRunButton(screen)).toBeVisible({ timeout: 15_000 });
};

export const newRunButton = (screen: Screen) =>
  screen.getByRole("button", { name: "New Run" }).first();

export const startRunButton = (screen: Screen) =>
  screen.getByRole("button", { name: "Start Run" }).first();

export const openNewRunSheet = async (screen: Screen) => {
  await newRunButton(screen).tap();
  await expect(screen.getByText("FLOW")).toBeVisible({ timeout: 15_000 });
};

const FIRST_READ_OUTLASTED_WAIT = /^operation timed out: /;

export const isLocatorTimeout = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  (error.code === "LOCATOR_NOT_FOUND" ||
    (error.code === "ACTION_FAILED" && FIRST_READ_OUTLASTED_WAIT.test(error.message)));

async function tapIosControl(control: Locator, source: Locator, destination: Locator) {
  await control.tap();
  try {
    await destination.waitFor({ timeout: 10_000 });
  } catch (error) {
    if (!isLocatorTimeout(error)) throw error;
    if ((await source.isVisible()) && (await control.isVisible())) await control.tap();
    await destination.waitFor({ timeout: 30_000 });
  }
}

export const openPhoneSettings = async (platform: string, screen: Screen) => {
  const settings = screen.getByRole("button", { name: "Settings" });
  if (platform !== "ios") return settings.tap();
  await tapIosControl(
    settings,
    screen.getByTestId("Inbox"),
    screen.getByText("Address", { exact: true }).first(),
  );
};

export const selectIosPhoto = (screen: Screen) =>
  tapIosControl(
    screen.getByRole("image", { name: /^Photo, / }).first(),
    screen.getByTestId("Photos"),
    screen.getByText("New Run", { exact: true }).first(),
  );

export const addPhotoToNewRunSheet = async (platform: string, screen: Screen) => {
  await (await revealPhoneText(screen, /^Add image/)).tap();
  if (platform === "ios") {
    await selectIosPhoto(screen);
  } else {
    await screen
      .getByText(/Photo taken on/)
      .first()
      .tap();
    const done = screen.getByRole("button", { name: "Done" }).or(screen.getByText("Done")).first();
    await done
      .or(screen.getByText("New Run", { exact: true }))
      .first()
      .waitFor();
    if (await done.isVisible()) await done.tap();
  }
  await expect(await revealPhoneText(screen, "Add image (1)")).toBeVisible();
};
