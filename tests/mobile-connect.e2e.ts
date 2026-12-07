import { expect } from "e2e";
import { phoneOnly, test } from "./support/mobile.ts";

test(
  "an unpaired phone opens on Connect after the native splash",
  phoneOnly,
  async ({ app, screen }) => {
    await app.open();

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
