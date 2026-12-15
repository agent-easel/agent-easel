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
  readonly projectId: string;
  readonly switchedProjectId: string;
}

interface StartedRun {
  readonly id: string;
  readonly flowName: string;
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

  get switchedProjectId(): string {
    return this.detail.switchedProjectId;
  }

  renameRun(key: string, title: string): Promise<void> {
    return this.control(`/rename/${key}`, { title });
  }

  answerQuestion(): Promise<void> {
    return this.control("/answerQuestion", {});
  }

  runTitle(key: string) {
    const seed = DETAIL_RUNS[key];
    if (!seed) throw new Error(`The phone detail host has no Run ${key}.`);
    return seed.title;
  }

  async runTitled(
    title: string,
    projectId = this.detail.projectId,
  ): Promise<StartedRun | undefined> {
    const rows = await this.runRows(projectId);
    const row = rows.find((entry) => entry.task.title === title);
    if (!row) return undefined;
    const detail = await this.call<RunDetail>(`/api/runs/${row.id}`);
    return {
      id: detail.id,
      flowName: detail.flowName,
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

  private runRows(projectId = this.detail.projectId): Promise<readonly RunSummary[]> {
    return this.call<readonly RunSummary[]>(`/api/runs?projectId=${projectId}`);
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
        await withAndroidReverse(device.unstable_raw.deviceId, platform, address.remotePort, () =>
          use(new PhoneDetailWorld(address)),
        );
      } finally {
        await stop();
      }
    },
    { scope: "worker" },
  ],
  pairPhone: async ({ app, openPairingLink, phoneDetail, platform, screen }, use) => {
    await use(() => pairPhoneTo(phoneDetail, app, platform, screen, openPairingLink));
  },
});
