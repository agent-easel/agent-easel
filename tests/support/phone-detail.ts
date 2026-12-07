import type { RunDetail, RunSummary } from "../../packages/contracts/src/index.ts";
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
  readonly photoPath: string;
  readonly photoDigest: string;
}

interface StartedRun {
  readonly id: string;
  readonly input: string;
  readonly digests: readonly string[];
}

const startDetailHost = () =>
  startPhoneHost<DetailAddress>(
    "tests/support/phone-detail-host.ts",
    DETAIL_READY,
    "The phone detail host exited before it seeded its Runs.",
  );

class PhoneDetailWorld extends PhoneHostWorld {
  private readonly detail: DetailAddress;

  constructor(address: DetailAddress) {
    super(address);
    this.detail = address;
  }

  get photoPath(): string {
    return this.detail.photoPath;
  }

  get photoDigest(): string {
    return this.detail.photoDigest;
  }

  renameRun(key: string, title: string): Promise<void> {
    return this.control(`/rename/${key}`, { title });
  }

  runTitle(key: string) {
    const seed = DETAIL_RUNS[key];
    if (!seed) throw new Error(`The phone detail host has no Run ${key}.`);
    return seed.title;
  }

  async runTitled(title: string): Promise<StartedRun | undefined> {
    const rows = await this.runRows();
    const row = rows.find((entry) => entry.task.title === title);
    if (!row) return undefined;
    const detail = await this.call<RunDetail>(`/api/runs/${row.id}`);
    return {
      id: detail.id,
      input: detail.input,
      digests: detail.images.map((image) => image.sha256),
    };
  }

  async countRunsWithTitle(title: string): Promise<number> {
    return (await this.runRows()).filter((entry) => entry.task.title === title).length;
  }

  async stagedImageStatus(sha256: string): Promise<number> {
    const response = await fetch(`${this.host}/api/run-images/${sha256}`, { method: "HEAD" });
    return response.status;
  }

  private async runRows(): Promise<readonly RunSummary[]> {
    const catalog = await this.call<{ readonly projects: readonly { readonly id: string }[] }>(
      "/api/projects",
    );
    const project = catalog.projects[0];
    if (!project) throw new Error("The phone detail host has no Project.");
    return this.call<readonly RunSummary[]>(`/api/runs?projectId=${project.id}`);
  }
}

export const detailTest = pairingLinkTest.extend<
  { pairPhone: () => Promise<void>; freshPhone: void },
  { phoneDetail: PhoneDetailWorld }
>({
  freshPhone: [
    async ({ device }, use) => {
      await device.installApp(undefined, { reinstall: true });
      await use();
    },
    { auto: true },
  ],
  phoneDetail: [
    async ({ device, platform }, use) => {
      const { address, stop } = await startDetailHost();
      try {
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
