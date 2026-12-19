import { expect } from "e2e";
import { openPhoneApp, phoneOnly, test } from "./support/mobile.ts";

test(
  "an unpaired phone opens on Connect after the native splash",
  { ...phoneOnly, timeout: 300_000 },
  async ({ app, platform, screen }) => {
    await openPhoneApp(app, platform);

    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible({ timeout: 60_000 });
    await expect(
      screen.getByText("The app talks to AgentEasel on your computer. Your Runs stay there."),
    ).toBeVisible();
    await expect(screen.getByText("Open AgentEasel on your computer")).toBeVisible();
    await expect(screen.getByText("Settings → Devices & access")).toBeVisible();
    await expect(screen.getByText("Click “Pair a phone” to show the code")).toBeVisible();
    await expect(screen.getByText("Scan pairing code")).toBeVisible();
    await expect(screen.getByText("Enter address")).toBeVisible();
  },
);
