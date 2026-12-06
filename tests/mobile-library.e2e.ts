import { expect } from "e2e";
import { phoneOnly } from "./support/mobile.ts";
import { pairingTest as test } from "./support/phone-pairing.ts";

const libraryTimeout = { ...phoneOnly, timeout: 180_000 };

test(
  "Library lists seeded Flows and Agents and opens a read-only detail",
  libraryTimeout,
  async ({ app, screen, pairingHost, openPairingLink }) => {
    await app.open();
    const code = await pairingHost.newCode();
    await openPairingLink(code);
    await expect(screen.getByText("Waiting for approval…")).toBeVisible();
    await pairingHost.decide("approve");
    await expect(screen.getByText("Inbox").first()).toBeVisible({ timeout: 20_000 });

    await screen.getByText("Library").tap();
    await expect(screen.getByText("Library Flow")).toBeVisible({ timeout: 20_000 });
    await expect(screen.getByText("Simple Flow")).toBeVisible();
    await expect(screen.getByText("3 blocks · branches · Join")).toBeVisible();
    await expect(screen.getByText("Library Agent")).toBeVisible({ timeout: 20_000 });

    await screen.getByText("Library Agent").tap();
    await expect(screen.getByText("EXECUTION")).toBeVisible({ timeout: 10_000 });
    await expect(screen.getByText("Approved")).toBeVisible();
    await expect(screen.getByText("Changes")).toBeVisible();
  },
);
