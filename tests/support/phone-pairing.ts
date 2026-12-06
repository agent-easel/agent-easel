import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { secrets, type Secret } from "e2e";
import type { FactoryClient, PhonePairing } from "../../packages/contracts/src/index.ts";
import { PASTED_LINK_SECRET, READY, pastedLinkFile } from "./phone-pairing-shared.ts";
import {
  decidePendingPhone,
  pairingLinkTest,
  phoneHostCall,
  startPhoneHost,
  withAndroidReverse,
} from "./phone-host.ts";

type HostAddress = { host: string; remotePort: number };

const startHost = () =>
  startPhoneHost<HostAddress>(
    "tests/support/phone-pairing-host.ts",
    READY,
    "The phone pairing host exited before it started.",
  );

class PairingHost {
  constructor(private readonly host: string) {}

  private call<A>(path: string, method: "GET" | "POST" = "GET") {
    return phoneHostCall<A>(this.host, path, method);
  }

  newCode(): Promise<string> {
    return this.call<PhonePairing>("/api/host/phone-pairing", "POST").then(
      (pairing) => pairing.payload,
    );
  }

  async newPastedCode(): Promise<Secret> {
    await mkdir(dirname(pastedLinkFile), { recursive: true });
    await writeFile(pastedLinkFile, await this.newCode(), { mode: 0o600 });
    return secrets.get(PASTED_LINK_SECRET);
  }

  clients(): Promise<readonly FactoryClient[]> {
    return this.call<readonly FactoryClient[]>("/api/host/clients");
  }

  decide(decision: "approve" | "deny"): Promise<FactoryClient> {
    return decidePendingPhone(this.host, decision);
  }
}

export const pairingTest = pairingLinkTest.extend<
  { freshPhone: void },
  { pairingHost: PairingHost }
>({
  pairingHost: [
    async ({ device, platform }, use) => {
      const { address, stop } = await startHost();
      try {
        await withAndroidReverse(device.unstable_raw.deviceId, platform, address.remotePort, () =>
          use(new PairingHost(address.host)),
        );
      } finally {
        await rm(pastedLinkFile, { force: true });
        await stop();
      }
    },
    { scope: "worker" },
  ],
  freshPhone: [
    async ({ device }, use) => {
      await device.installApp(undefined, { reinstall: true });
      await use();
    },
    { auto: true },
  ],
});
