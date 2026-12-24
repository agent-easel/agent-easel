import { expect } from "e2e";
import { openPhoneApp, phoneBackButton, phoneOnly, rowText } from "./support/mobile.ts";
import { pairingTest as test } from "./support/phone-pairing.ts";

const libraryTimeout = { ...phoneOnly, timeout: 240_000 };

test(
  "Library switches between seeded Flows and Agents and opens each read-only detail",
  libraryTimeout,
  async ({ app, screen, platform, pairingHost, openPairingLink }) => {
    const segment = (name: "Flows" | "Agents") =>
      screen.getByRole(platform === "ios" ? "tab" : "radio", { name });
    const expectChosen = (name: "Flows" | "Agents") =>
      platform === "ios"
        ? expect(segment(name)).toBeSelected()
        : expect(segment(name)).toBeChecked();

    await openPhoneApp(app, platform);
    const code = await pairingHost.newCode();
    await openPairingLink(code);
    await expect(screen.getByText("Waiting for approval…")).toBeVisible();
    await pairingHost.decide("approve");
    await expect(screen.getByText("Inbox").first()).toBeVisible({ timeout: 20_000 });

    await screen.getByText("Library").tap();
    await expectChosen("Flows");
    if (platform === "android") {
      await expect(screen.getByRole("button", { name: "Search" })).toBeHidden();
    }
    await expect(rowText(screen, "Library Flow")).toBeVisible({ timeout: 20_000 });
    await expect(rowText(screen, "Simple Flow")).toBeVisible();
    await expect(rowText(screen, "3 blocks · branches · Join")).toBeVisible();
    await expect(rowText(screen, "Library Agent")).toBeHidden();

    await rowText(screen, "Library Flow").tap();
    await expect(screen.getByText("BLOCKS")).toBeVisible({ timeout: 10_000 });
    await expect(screen.getByText("Agent · Left")).toBeVisible();
    await expect(screen.getByText("Join · Join")).toBeVisible();
    await phoneBackButton(screen, "Library").tap();

    await segment("Agents").tap();
    await expectChosen("Agents");
    await expect(rowText(screen, "Library Agent")).toBeVisible({ timeout: 10_000 });
    await expect(rowText(screen, "Library Flow")).toBeHidden();
    await expect(rowText(screen, "Simple Flow")).toBeHidden();

    await rowText(screen, "Library Agent").tap();
    await expect(screen.getByText("EXECUTION")).toBeVisible({ timeout: 10_000 });
    await expect(screen.getByText("Approved")).toBeVisible();
    await expect(screen.getByText("Changes")).toBeVisible();
    await phoneBackButton(screen, "Library").tap();

    await expectChosen("Agents");
    await segment("Flows").tap();
    await expectChosen("Flows");
    await expect(rowText(screen, "Simple Flow")).toBeVisible({ timeout: 10_000 });
    await expect(rowText(screen, "Library Agent")).toBeHidden();
  },
);
