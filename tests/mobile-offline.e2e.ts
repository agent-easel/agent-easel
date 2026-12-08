import { expect } from "e2e";
import type { Screen } from "e2e";
import type { Device } from "@e2e-dev/mobile";
import { detailSegment, openRunRow, phoneOnly, revealPhoneText } from "./support/mobile.ts";
import { offlineWorldTest as test } from "./support/phone-world.ts";

const ASKING = "Agent asked about empty-state wording";
const WORKING = "Diagnostic log export";
const SETTLED = "Clearer onboarding copy";
const STOPPED = "Search result filters";
const REVOKED = "This phone was disconnected on your computer.";

const journey = { ...phoneOnly, timeout: 420_000 };

const bannerTitle = (screen: Screen) => screen.getByText("Server unreachable").first();

const backToList = async (device: Device, platform: string, screen: Screen) => {
  if (platform === "ios")
    await screen
      .getByTestId("BackButton")
      .or(screen.getByRole("button", { name: "Back" }))
      .first()
      .tap();
  else await device.back();
  await expect(await revealPhoneText(screen, STOPPED)).toBeVisible();
};

const libraryRow = (screen: Screen) => screen.getByText(/\d+ blocks?/).first();

const startsNewRun = (platform: string, screen: Screen) =>
  platform === "ios"
    ? screen.getByRole("button", { name: "New Run" })
    : screen.getByText("+ New Run");

test(
  "an unreachable computer keeps the phone's data, disables Start, and recovers on Retry",
  journey,
  async ({ app, device, phoneOffline, pairPhone, platform, screen }) => {
    await pairPhone();
    await expect(screen.getByText("NEEDS YOU · 1")).toBeVisible({ timeout: 60_000 });
    await screen.getByRole("tab", { name: "Runs" }).tap();
    await expect(await revealPhoneText(screen, STOPPED)).toBeVisible();
    await openRunRow(screen, SETTLED, "up");
    await detailSegment(platform, screen, "Input").tap();
    await expect(await revealPhoneText(screen, /Start again with this input/)).toBeVisible();
    await backToList(device, platform, screen);
    await expect(bannerTitle(screen)).toBeHidden();

    await screen.getByText("Library").tap();
    await expect(libraryRow(screen)).toBeVisible({ timeout: 30_000 });
    await screen.getByText("Inbox").first().tap();

    const retry = screen.getByText("Retry").first();
    await phoneOffline.withServerStopped(async () => {
      await screen.getByText("Library").tap();

      await expect(bannerTitle(screen)).toBeVisible({ timeout: 60_000 });
      await expect(screen.getByText(/Showing data from \d{1,2}:\d{2}/)).toBeVisible();
      await expect(libraryRow(screen)).toBeVisible();
      await expect(screen.getByText(REVOKED)).toBeHidden();
      await app.screenshot("offline-library-banner");

      await screen.getByRole("tab", { name: "Runs" }).tap();
      await screen.scrollUntilVisible(bannerTitle(screen), { direction: "up", timeout: 30_000 });
      await expect(await revealPhoneText(screen, ASKING)).toBeVisible();
      await expect(await revealPhoneText(screen, STOPPED)).toBeVisible();
      await revealPhoneText(screen, "Retry", "up");
      await app.screenshot("offline-runs-banner");

      await screen.getByText("Inbox").first().tap();
      await expect(await revealPhoneText(screen, WORKING)).toBeVisible();
      await startsNewRun(platform, screen)
        .first()
        .tap()
        .catch(() => undefined);
      await expect(screen.getByText("FLOW")).toBeHidden();
      await app.screenshot("offline-inbox-banner-start-disabled");

      await screen.getByRole("tab", { name: "Runs" }).tap();
      await openRunRow(screen, SETTLED, "up");
      await expect(bannerTitle(screen)).toBeVisible();
      await detailSegment(platform, screen, "Input").tap();
      await (
        await revealPhoneText(screen, /Start again with this input/)
      )
        .tap()
        .catch(() => undefined);
      await expect(screen.getByText("New Run again")).toBeHidden();
      await app.screenshot("offline-run-detail-start-again-disabled");
      await backToList(device, platform, screen);

      await screen.scrollUntilVisible(retry, { direction: "up", timeout: 30_000 });
      await retry.tap();
      await expect(bannerTitle(screen)).toBeVisible({ timeout: 30_000 });
      await app.screenshot("offline-retry-still-unreachable");
    });

    await phoneOffline.finishRun("diagnostic-log", "Merged the log export as PR #42.");
    await retry.tap().catch(() => undefined);

    await expect(bannerTitle(screen)).toBeHidden({ timeout: 60_000 });
    await screen.getByText("Inbox").first().tap();
    await expect(screen.getByText("WORKING · 1")).toBeHidden({ timeout: 60_000 });
    await expect(screen.getByText("NEW RESULTS · 1")).toBeVisible();
    await startsNewRun(platform, screen).first().tap();
    await expect(screen.getByText("FLOW")).toBeVisible({ timeout: 15_000 });
    await app.screenshot("recovered-new-run-sheet");
  },
);

test(
  "a phone revoked on the computer shows the disconnected message, not the unreachable banner",
  journey,
  async ({ phoneOffline, pairPhone, screen }) => {
    await pairPhone();
    await screen.getByText("Library").tap();

    await phoneOffline.revokePhone();

    await expect(screen.getByText(REVOKED)).toBeVisible({ timeout: 60_000 });
    await expect(bannerTitle(screen)).toBeHidden();
    await expect(screen.getByText("Scan pairing code")).toBeVisible();
  },
);
