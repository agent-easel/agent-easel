import { expect } from "e2e";
import { openPhoneApp, phoneOnly, reinstallPhone } from "./support/mobile.ts";
import { pairingTest as test } from "./support/phone-pairing.ts";

const WAITING = "Waiting for approval…";
const UNREACHABLE_ADDRESS = "https://127.0.0.1:1";

test(
  "a phone pairs through the second address, shows both addresses after relaunch and starts clean after reinstall",
  { ...phoneOnly, timeout: 300_000 },
  async ({ app, device, platform, screen, pairingHost, openPairingLink }) => {
    await openPhoneApp(app, platform);
    await expect(screen.getByText("Connect to AgentEasel")).toBeVisible({ timeout: 60_000 });

    const link = new URL(await pairingHost.newCode());
    const address = link.searchParams.get("address")!;
    link.searchParams.delete("address");
    link.searchParams.append("address", UNREACHABLE_ADDRESS);
    link.searchParams.append("address", address);
    await openPairingLink(link.toString());
    await expect(screen.getByText("Approve this phone on your computer")).toBeVisible();
    await expect(screen.getByText(WAITING)).toBeVisible();
    await expect(screen.getByText(/127\.0\.0\.1:\d+ · certificate verified/)).toBeVisible();

    await pairingHost.decide("approve");
    await expect(screen.getByText("Inbox").first()).toBeVisible({ timeout: 20_000 });

    await openPhoneApp(app, platform);
    await expect(screen.getByText("Inbox").first()).toBeVisible();
    await expect(screen.getByText("Connect to AgentEasel")).toBeHidden();
    await screen.getByRole("button", { name: "Settings" }).tap();
    await expect(screen.getByText("Connected", { exact: true })).toBeVisible();
    await expect(screen.getByText(new URL(address).host, { exact: true }).first()).toBeVisible();
    await expect(screen.getByText("Address 2", { exact: true })).toBeVisible();
    await expect(
      screen.getByText(new URL(UNREACHABLE_ADDRESS).host, { exact: true }),
    ).toBeVisible();
    await app.screenshot("connection-after-second-address");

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
    if (platform === "ios") await screen.getByRole("textbox").press("Enter");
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
