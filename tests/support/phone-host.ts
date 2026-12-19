import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import type { App, Screen } from "e2e";
import type { FactoryClient, PhonePairing, Result } from "../../packages/contracts/src/index.ts";
import { openPhoneApp, retryIosXcrunTimeout, test as phone } from "./mobile.ts";

export async function startPhoneHost<A>(
  scriptPath: string,
  readyMarker: string,
  stoppedMessage: string,
): Promise<{ readonly address: A; readonly stop: () => Promise<void> }> {
  const child = spawn(process.execPath, ["--conditions=factory-source", scriptPath], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout });
  const ready = (async () => {
    for await (const line of lines)
      if (line.startsWith(readyMarker)) return JSON.parse(line.slice(readyMarker.length)) as A;
    throw new Error(stoppedMessage);
  })();
  let address: A;
  try {
    address = await ready;
  } catch (cause) {
    child.kill("SIGTERM");
    throw cause;
  }
  child.stdout.resume();
  return {
    address,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      await once(child, "exit");
    },
  };
}

export async function phoneHostCall<A>(
  host: string,
  path: string,
  method: "GET" | "POST" = "GET",
): Promise<A> {
  const response = await fetch(`${host}${path}`, {
    method,
    headers: method === "GET" ? {} : { "X-Factory-Request": "1" },
  });
  const result = (await response.json()) as Result<A>;
  if (!result.ok) throw new Error(`${method} ${path} failed: ${result.error.message}`);
  return result.value;
}

export async function withAndroidReverse(
  deviceId: string,
  platform: string,
  remotePort: number,
  run: () => Promise<void>,
): Promise<void> {
  const port = `tcp:${String(remotePort)}`;
  const adb = (...args: string[]) =>
    execFileSync("adb", ["-s", deviceId, ...args], { stdio: "ignore" });
  if (platform === "android") adb("reverse", port, port);
  try {
    await run();
  } finally {
    if (platform === "android") adb("reverse", "--remove", port);
  }
}

export async function decidePendingPhone(
  host: string,
  decision: "approve" | "deny",
): Promise<FactoryClient> {
  const clients = await phoneHostCall<readonly FactoryClient[]>(host, "/api/host/clients");
  const pending = clients.filter(
    (client) => client.kind === "phone" && client.status === "pending",
  );
  if (pending.length !== 1)
    throw new Error(`Expected one pending phone, found ${String(pending.length)}.`);
  return phoneHostCall<FactoryClient>(
    host,
    `/api/host/clients/${pending[0]!.id}/${decision}`,
    "POST",
  );
}

export class PhoneHostWorld {
  protected readonly address: {
    readonly hostPort: number;
    readonly controlPort: number;
  };

  constructor(address: { readonly hostPort: number; readonly controlPort: number }) {
    this.address = address;
  }

  protected get host() {
    return `http://127.0.0.1:${String(this.address.hostPort)}`;
  }

  protected call<A>(path: string, method: "GET" | "POST" = "GET") {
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

  async denyPendingPhones(): Promise<void> {
    const clients = await this.call<readonly FactoryClient[]>("/api/host/clients");
    for (const client of clients) {
      if (client.kind === "phone" && client.status === "pending") {
        await this.call<FactoryClient>(`/api/host/clients/${client.id}/deny`, "POST");
      }
    }
  }

  protected async control(path: string, body: Record<string, string>): Promise<void> {
    const response = await fetch(`http://127.0.0.1:${String(this.address.controlPort)}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} answered ${String(response.status)}.`);
  }
}

export async function newestPhone(host: string): Promise<FactoryClient> {
  const clients = await phoneHostCall<readonly FactoryClient[]>(host, "/api/host/clients");
  const newest = clients
    .filter((client) => client.kind === "phone")
    .toSorted((a, b) => b.requestedAt.localeCompare(a.requestedAt))[0];
  if (!newest) throw new Error("No phone has asked this host for access.");
  return newest;
}

export async function revokeNewestPhone(host: string): Promise<FactoryClient> {
  const client = await newestPhone(host);
  return phoneHostCall<FactoryClient>(host, `/api/host/clients/${client.id}/revoke`, "POST");
}

const PAIRING_WAIT_MS = 60_000;
const waitingForApproval = (screen: Screen) => screen.getByText("Waiting for approval…");
const rateLimited = (screen: Screen) => screen.getByText(/Too many access requests/);

export const pairingLinkTest = phone.extend<{ openPairingLink: (link: string) => Promise<void> }>({
  openPairingLink: async ({ device, platform, screen }, use) => {
    await use(async (link) => {
      await retryIosXcrunTimeout(platform, () => device.openLink(link));
      if (platform !== "ios") return;
      const confirm = screen.getByRole("button", { name: "Open", exact: true });
      await confirm
        .or(waitingForApproval(screen))
        .or(rateLimited(screen))
        .or(screen.getByText(/certificate does not match the pairing code/))
        .first()
        .waitFor({ timeout: PAIRING_WAIT_MS });
      for (let attempt = 0; attempt < 3 && (await confirm.isVisible()); attempt += 1) {
        await confirm.tap();
        const dismissed = await confirm.waitFor({ state: "hidden", timeout: 10_000 }).then(
          () => true,
          () => false,
        );
        if (dismissed) break;
      }
    });
  },
});

const waitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const phoneIsUnpaired = async (screen: Screen) => {
  const connect = screen.getByText("Connect to AgentEasel");
  await connect.or(screen.getByText("Inbox")).first().waitFor({ timeout: PAIRING_WAIT_MS });
  return connect.isVisible();
};

export async function pairPhoneTo(
  world: PhoneHostWorld,
  app: App,
  platform: string,
  screen: Screen,
  openPairingLink: (link: string) => Promise<void>,
): Promise<void> {
  await openPhoneApp(app, platform);
  if (!(await phoneIsUnpaired(screen))) return;
  const limited = rateLimited(screen);
  const waiting = waitingForApproval(screen);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await openPairingLink(await world.pairingCode());
      await waiting.or(limited).first().waitFor({ timeout: PAIRING_WAIT_MS });
    } catch (error) {
      await world.denyPendingPhones().catch(() => undefined);
      throw error;
    }
    if (await waiting.isVisible()) {
      await world.approvePhone();
      await screen.getByText("Inbox").first().waitFor({ state: "visible", timeout: 40_000 });
      return;
    }
    await waitMs(62_000);
    await openPhoneApp(app, platform);
  }
  throw new Error("The host kept refusing this phone's access requests.");
}
