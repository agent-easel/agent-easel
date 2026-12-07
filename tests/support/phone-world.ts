import type { FactoryClient } from "../../packages/contracts/src/index.ts";
import type { Device } from "@e2e-dev/mobile";
import {
  newestPhone,
  pairingLinkTest,
  pairPhoneTo,
  PhoneHostWorld,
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

class PhoneWorld extends PhoneHostWorld {
  finishRun(key: string, message: string): Promise<void> {
    return this.control(`/${key}`, { message });
  }

  async withServerStopped(verify: () => Promise<void>): Promise<void> {
    await this.control("/stop-server", {});
    try {
      await verify();
    } finally {
      await this.control("/start-server", {});
    }
  }

  revokePhone(): Promise<FactoryClient> {
    return revokeNewestPhone(this.host);
  }

  async phoneStatus(): Promise<FactoryClient["status"]> {
    return (await newestPhone(this.host)).status;
  }

  runTitle(key: string) {
    const seed = PHONE_RUNS.find((run) => run.key === key);
    if (!seed) throw new Error(`The phone world has no Run ${key}.`);
    return seed.title;
  }
}

const useWorld = async (
  device: Device,
  platform: string,
  use: (world: PhoneWorld) => Promise<void>,
) => {
  const { address, stop } = await startWorld();
  try {
    await withAndroidReverse(device.unstable_raw.deviceId, platform, address.remotePort, () =>
      use(new PhoneWorld(address)),
    );
  } finally {
    await stop();
  }
};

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
    async ({ device, platform }, use) => useWorld(device, platform, use),
    { scope: "worker" },
  ],
  pairPhone: async ({ app, openPairingLink, phoneWorld, screen }, use) => {
    await use(() => pairPhoneTo(phoneWorld, app, screen, openPairingLink));
  },
});

export const offlineWorldTest = pairingLinkTest.extend<
  { pairPhone: () => Promise<void>; freshPhone: void },
  { phoneOffline: PhoneWorld }
>({
  freshPhone: [
    async ({ device }, use) => {
      await device.installApp(undefined, { reinstall: true });
      await use();
    },
    { auto: true },
  ],
  phoneOffline: [
    async ({ device, platform }, use) => useWorld(device, platform, use),
    { scope: "worker" },
  ],
  pairPhone: async ({ app, openPairingLink, phoneOffline, screen }, use) => {
    await use(() => pairPhoneTo(phoneOffline, app, screen, openPairingLink));
  },
});
