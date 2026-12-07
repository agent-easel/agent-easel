import {
  pairPhoneTo,
  pairingLinkTest,
  PhoneHostWorld,
  startPhoneHost,
  withAndroidReverse,
} from "./phone-host.ts";
import { DETAIL_READY, DETAIL_RUNS } from "./phone-detail-shared.ts";

interface DetailAddress {
  readonly hostPort: number;
  readonly remotePort: number;
  readonly controlPort: number;
  readonly runs: Readonly<Record<string, string>>;
}

const startDetailHost = () =>
  startPhoneHost<DetailAddress>(
    "tests/support/phone-detail-host.ts",
    DETAIL_READY,
    "The phone detail host exited before it seeded its Runs.",
  );

class PhoneDetailWorld extends PhoneHostWorld {
  renameRun(key: string, title: string): Promise<void> {
    return this.control(`/rename/${key}`, { title });
  }

  runTitle(key: string) {
    const seed = DETAIL_RUNS[key];
    if (!seed) throw new Error(`The phone detail host has no Run ${key}.`);
    return seed.title;
  }
}

export const detailTest = pairingLinkTest.extend<
  { pairPhone: () => Promise<void> },
  { phoneDetail: PhoneDetailWorld }
>({
  phoneDetail: [
    async ({ device, platform }, use) => {
      const { address, stop } = await startDetailHost();
      try {
        await device.installApp(undefined, { reinstall: true });
        await withAndroidReverse(device.unstable_raw.deviceId, platform, address.remotePort, () =>
          use(new PhoneDetailWorld(address)),
        );
      } finally {
        await stop();
      }
    },
    { scope: "worker" },
  ],
  pairPhone: async ({ app, openPairingLink, phoneDetail, screen }, use) => {
    await use(() => pairPhoneTo(phoneDetail, app, screen, openPairingLink));
  },
});
