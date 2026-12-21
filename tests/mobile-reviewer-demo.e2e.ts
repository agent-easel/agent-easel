import { expect } from "e2e";
import { detailSegment, openPhoneApp, openRunRow, phoneOnly } from "./support/mobile.ts";
import { pairingLinkTest as test, withAndroidReverse } from "./support/phone-host.ts";

test(
  "a fresh reviewer phone polls for approval and reads the demo result from the Inbox",
  { ...phoneOnly, timeout: 300_000 },
  async ({ app, device, openPairingLink, platform, screen }) => {
    await openPhoneApp(app, platform);
    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible({ timeout: 60_000 });

    const { startReviewerDemo } = await import("../scripts/dev/reviewer-demo.ts");
    const demo = await startReviewerDemo("127.0.0.1");
    try {
      await withAndroidReverse(device.unstable_raw.deviceId, platform, demo.port, async () => {
        await openPairingLink(demo.link);
        await expect(screen.getByText("Waiting for approval…")).toBeVisible({ timeout: 60_000 });
        await demo.approve();

        await expect(screen.getByText("Inbox").first()).toBeVisible({ timeout: 40_000 });
        await expect(screen.getByText("NEW RESULTS · 1")).toBeVisible();
        await openRunRow(screen, "Clearer onboarding copy");
        await detailSegment(platform, screen, "Result").tap();
        await expect(screen.getByText("Updated the Atlas welcome copy.")).toBeVisible();
      });
    } finally {
      await demo.close();
    }
  },
);
