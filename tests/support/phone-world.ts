import type { FactoryClient, PhonePairing } from "../../packages/contracts/src/index.ts";
import {
  decidePendingPhone,
  newestPhone,
  pairingLinkTest,
  phoneHostCall,
  revokeNewestPhone,
  startPhoneHost,
  withAndroidReverse,
} from "./phone-host.ts";
import { PHONE_RUNS, WORLD_READY } from "./phone-world-shared.ts";

interface WorldAddress {
  readonly hostPort: number;
  readonly remotePort: number;
  readonly controlPort: number;
  readonly runs: Readonly<Record<string, string>>;
}

const startWorld = () =>
  startPhoneHost<WorldAddress>(
    "tests/support/phone-world-host.ts",
    WORLD_READY,
    "The phone world exited before it seeded its Runs.",
  );

class PhoneWorld {
  constructor(private readonly address: WorldAddress) {}

  private get host() {
    return `http://127.0.0.1:${String(this.address.hostPort)}`;
  }

  private call<A>(path: string, method: "GET" | "POST" = "GET") {
    return phoneHostCall<A>(this.host, path, method);
  }

  pairingCode(): Promise<string> {
    return this.call<PhonePairing>("/api/host/phone-pairing", "POST").then(
      (pairing) => pairing.payload,
    );
  }

  approvePhone(): Promise<FactoryClient> {
    return decidePendingPhone(this.host, "approve");
  }

  revokePhone(): Promise<FactoryClient> {
    return revokeNewestPhone(this.host);
  }

  async phoneStatus(): Promise<FactoryClient["status"]> {
    return (await newestPhone(this.host)).status;
  }

  async finishRun(key: string, message: string): Promise<void> {
    const response = await fetch(`http://127.0.0.1:${String(this.address.controlPort)}/${key}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message }),
    });
    if (!response.ok) throw new Error(`Finishing ${key} answered ${String(response.status)}.`);
  }

  runTitle(key: string) {
    const seed = PHONE_RUNS.find((run) => run.key === key);
    if (!seed) throw new Error(`The phone world has no Run ${key}.`);
    return seed.title;
  }
}

export const worldTest = pairingLinkTest.extend<
  { pairPhone: () => Promise<void>; freshPhone: void },
  { phoneWorld: PhoneWorld }
>({
  freshPhone: [
    async ({ device }, use) => {
      await device.installApp(undefined, { reinstall: true });
      await use();
    },
    { auto: true },
  ],
  phoneWorld: [
    async ({ device, platform }, use) => {
      const { address, stop } = await startWorld();
      try {
        await withAndroidReverse(device.unstable_raw.deviceId, platform, address.remotePort, () =>
          use(new PhoneWorld(address)),
        );
      } finally {
        await stop();
      }
    },
    { scope: "worker" },
  ],
  pairPhone: async ({ app, openPairingLink, phoneWorld, screen }, use) => {
    await use(async () => {
      await app.open();
      const connect = screen.getByText("Connect to AgentEasel");
      const unpaired = await connect
        .waitFor({ state: "visible", timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      if (!unpaired) return;
      await openPairingLink(await phoneWorld.pairingCode());
      await phoneWorld.approvePhone();
      await screen.getByText("Inbox").first().waitFor({ state: "visible", timeout: 40_000 });
    });
  },
});
