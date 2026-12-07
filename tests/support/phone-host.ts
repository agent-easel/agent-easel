import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import type { FactoryClient, Result } from "../../packages/contracts/src/index.ts";
import { test as phone } from "./mobile.ts";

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

export async function newestPhone(host: string): Promise<FactoryClient> {
  const clients = await phoneHostCall<readonly FactoryClient[]>(host, "/api/host/clients");
  const newest = clients
    .filter((client) => client.kind === "phone")
    .toSorted((a, b) => b.requestedAt.localeCompare(a.requestedAt))[0];
  if (!newest) throw new Error("No phone has asked this host for access.");
  return newest;
}

export async function revokeNewestPhone(host: string): Promise<FactoryClient> {
  const phone = await newestPhone(host);
  return phoneHostCall<FactoryClient>(host, `/api/host/clients/${phone.id}/revoke`, "POST");
}

export const pairingLinkTest = phone.extend<{ openPairingLink: (link: string) => Promise<void> }>({
  openPairingLink: async ({ device, platform, screen }, use) => {
    await use(async (link) => {
      await device.openLink(link);
      if (platform !== "ios") return;
      const confirm = screen.getByRole("button", { name: "Open" });
      const asked = await confirm
        .waitFor({ state: "visible", timeout: 3_000 })
        .then(() => true)
        .catch(() => false);
      if (asked) await confirm.tap();
    });
  },
});
