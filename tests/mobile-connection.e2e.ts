import { expect } from "e2e";
import { openPhoneApp, openPhoneSettings, phoneOnly, revealPhoneText } from "./support/mobile.ts";
import { worldTest as test } from "./support/phone-world.ts";

const journey = { ...phoneOnly, timeout: 300_000 };
const REVOKED = "This phone was disconnected on your computer.";

test(
  "Connection shows the server and this phone, and offers no device management",
  journey,
  async ({ pairPhone, platform, screen }) => {
    await pairPhone();

    await openPhoneSettings(platform, screen);

    await expect(screen.getByText("Connected")).toBeVisible({ timeout: 40_000 });
    await expect(screen.getByText("Address", { exact: true })).toBeVisible();
    await expect(screen.getByText(/^127\.0\.0\.1:\d+$/).first()).toBeVisible();
    await expect(screen.getByText("Certificate")).toBeVisible();
    await expect(screen.getByText("Verified")).toBeVisible();
    await expect(screen.getByText("Version")).toBeVisible();
    await expect(screen.getByText("9.0.0")).toBeVisible();
    await expect(screen.getByText("Name", { exact: true })).toBeVisible();
    await expect(screen.getByText("Paired", { exact: true })).toBeVisible();
    await expect(
      await revealPhoneText(screen, /revoke this phone at any time in Settings/),
    ).toBeVisible();
    await expect(await revealPhoneText(screen, "Disconnect this phone")).toBeVisible();
    await expect(screen.getByText(/approve|revoke device|other devices/i)).toBeHidden();
  },
);

test(
  "Disconnect this phone ends its own access and returns to Connect",
  journey,
  async ({ app, phoneWorld, pairPhone, platform, screen }) => {
    await pairPhone();
    await openPhoneSettings(platform, screen);
    const disconnect = await revealPhoneText(screen, "Disconnect this phone");
    await disconnect.tap();
    await screen.getByRole("button", { name: "Cancel" }).tap();
    await expect(disconnect).toBeVisible();
    expect(await phoneWorld.phoneStatus()).toBe("approved");

    await disconnect.tap();
    await screen.getByRole("button", { name: "Disconnect", exact: true }).tap();

    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible({ timeout: 40_000 });
    await expect(screen.getByText(REVOKED)).toBeHidden();
    expect(await phoneWorld.phoneStatus()).toBe("revoked");

    await openPhoneApp(app, platform);
    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible();
  },
);

for (const [screenName, open] of [
  ["the Connection screen", "Settings"],
  ["another tab", "Library"],
] as const) {
  test(
    `a phone revoked on the computer returns to Connect with a message from ${screenName}`,
    journey,
    async ({ phoneWorld, pairPhone, platform, screen }) => {
      await pairPhone();
      if (open === "Settings") {
        await openPhoneSettings(platform, screen);
        await expect(screen.getByText("Connected")).toBeVisible({ timeout: 40_000 });
      } else {
        await screen.getByText(open).tap();
      }

      await phoneWorld.revokePhone();

      await expect(screen.getByText(REVOKED)).toBeVisible({ timeout: 60_000 });
      await expect(screen.getByText("Scan pairing code")).toBeVisible();
    },
  );
}
