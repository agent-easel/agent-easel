import { expect } from "e2e";
import { openPhoneApp, phoneOnly } from "./support/mobile.ts";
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
    await expect(screen.getByText("Library Flow")).toBeVisible({ timeout: 20_000 });
    await expect(screen.getByText("Simple Flow")).toBeVisible();
    await expect(screen.getByText("3 blocks · branches · Join")).toBeVisible();
    await expect(screen.getByText("Library Agent")).toBeHidden();

    await screen.getByText("Library Flow").tap();
    await expect(screen.getByText("BLOCKS")).toBeVisible({ timeout: 10_000 });
    await expect(screen.getByText("Agent · Left")).toBeVisible();
    await expect(screen.getByText("Join · Join")).toBeVisible();
    await screen.getByRole("button", { name: "Back" }).tap();

    await segment("Agents").tap();
    await expectChosen("Agents");
    await expect(screen.getByText("Library Agent")).toBeVisible({ timeout: 10_000 });
    await expect(screen.getByText("Library Flow")).toBeHidden();
    await expect(screen.getByText("Simple Flow")).toBeHidden();

    await screen.getByText("Library Agent").tap();
    await expect(screen.getByText("EXECUTION")).toBeVisible({ timeout: 10_000 });
    await expect(screen.getByText("Approved")).toBeVisible();
    await expect(screen.getByText("Changes")).toBeVisible();
    await screen.getByRole("button", { name: "Back" }).tap();

    await expectChosen("Agents");
    await segment("Flows").tap();
    await expectChosen("Flows");
    await expect(screen.getByText("Simple Flow")).toBeVisible({ timeout: 10_000 });
    await expect(screen.getByText("Library Agent")).toBeHidden();
  },
);
