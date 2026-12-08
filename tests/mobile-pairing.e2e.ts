import { expect } from "e2e";
import { openPhoneApp, phoneOnly, reinstallPhone } from "./support/mobile.ts";
import { pairingTest as test } from "./support/phone-pairing.ts";

const WAITING = "Waiting for approval…";

test(
  "a phone paired from a deep link waits for approval, lands on Inbox, stays paired and starts clean after reinstall",
  { ...phoneOnly, timeout: 180_000 },
  async ({ app, device, platform, screen, pairingHost, openPairingLink }) => {
    await openPhoneApp(app, platform);
    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible({ timeout: 60_000 });

    await openPairingLink(await pairingHost.newCode());
    await expect(screen.getByText("Approve this phone on your computer")).toBeVisible();
    await expect(screen.getByText(WAITING)).toBeVisible();
    await expect(screen.getByText(/127\.0\.0\.1:\d+ · certificate verified/)).toBeVisible();

    await pairingHost.decide("approve");
    await expect(screen.getByText("Inbox").first()).toBeVisible({ timeout: 20_000 });

    await openPhoneApp(app, platform);
    await expect(screen.getByText("Inbox").first()).toBeVisible();
    await expect(screen.getByText("Connect to AgentEasel")).toBeHidden();

    await reinstallPhone(device, platform);
    await openPhoneApp(app, platform);
    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible({ timeout: 60_000 });
  },
);

test(
  "a denied phone returns to Connect with the owner's answer",
  { ...phoneOnly, timeout: 180_000 },
  async ({ app, platform, screen, pairingHost }) => {
    await openPhoneApp(app, platform);
    await screen.getByText("Enter address").tap();
    await screen
      .getByPlaceholder("https://factory.tail.example:4312")
      .fill(await pairingHost.newPastedCode());
    await screen.getByText("Continue").tap();
    await expect(screen.getByText(WAITING)).toBeVisible();

    await pairingHost.decide("deny");
    await expect(
      screen.getByText("Your computer denied this phone. Ask the owner to pair it again."),
    ).toBeVisible({ timeout: 20_000 });
    await expect(screen.getByText("Scan pairing code")).toBeVisible();
  },
);

test(
  "cancelling while waiting returns to Connect and forgets the request",
  { ...phoneOnly, timeout: 180_000 },
  async ({ app, platform, screen, pairingHost, openPairingLink }) => {
    await openPhoneApp(app, platform);
    await openPairingLink(await pairingHost.newCode());
    await expect(screen.getByText(WAITING)).toBeVisible();

    await screen.getByText("Cancel").tap();
    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible({ timeout: 60_000 });

    await openPhoneApp(app, platform);
    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible({ timeout: 60_000 });
    await expect(screen.getByText(WAITING)).toBeHidden();
  },
);

test(
  "a pairing code whose fingerprint does not match the server sends nothing",
  { ...phoneOnly, timeout: 120_000 },
  async ({ app, platform, screen, pairingHost, openPairingLink }) => {
    const before = (await pairingHost.clients()).length;
    const genuine = new URL(await pairingHost.newCode());
    const fingerprint = genuine.searchParams.get("fingerprint")!;
    genuine.searchParams.set(
      "fingerprint",
      `${fingerprint[0] === "A" ? "B" : "A"}${fingerprint.slice(1)}`,
    );

    await openPhoneApp(app, platform);
    await openPairingLink(genuine.toString());
    await expect(
      screen.getByText(
        "The server's certificate does not match the pairing code. Nothing was sent. Check that you scanned the code on your own computer.",
      ),
    ).toBeVisible();
    expect((await pairingHost.clients()).length).toBe(before);

    await screen.getByText("Back").tap();
    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible({ timeout: 60_000 });
  },
);
