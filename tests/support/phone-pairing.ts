import { execFileSync, spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { secrets, type Secret } from "e2e";
import { once } from "node:events";
import { createInterface } from "node:readline";
import type { FactoryClient, PhonePairing, Result } from "../../packages/contracts/src/index.ts";
import { test as phone } from "./mobile.ts";
import { PASTED_LINK_SECRET, READY, pastedLinkFile } from "./phone-pairing-shared.ts";

type HostAddress = { host: string; remotePort: number };

async function startHost(): Promise<{ address: HostAddress; stop: () => Promise<void> }> {
  const child = spawn(
    process.execPath,
    ["--conditions=factory-source", "tests/support/phone-pairing-host.ts"],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const lines = createInterface({ input: child.stdout });
  const ready = (async () => {
    for await (const line of lines) if (line.startsWith(READY)) return line.slice(READY.length);
    throw new Error(
      `The phone pairing host exited with ${String(child.exitCode)} before it started.`,
    );
  })();
  let first: string;
  try {
    first = await ready;
  } catch (cause) {
    child.kill("SIGTERM");
    throw cause;
  }
  child.stdout.resume();
  return {
    address: JSON.parse(first) as HostAddress,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      await once(child, "exit");
    },
  };
}

class PairingHost {
  readonly #host: string;

  constructor(host: string) {
    this.#host = host;
  }

  async #call<A>(path: string, method = "GET"): Promise<A> {
    const response = await fetch(`${this.#host}${path}`, {
      method,
      headers: method === "GET" ? {} : { "X-Factory-Request": "1" },
    });
    const result = (await response.json()) as Result<A>;
    if (!result.ok) throw new Error(`${method} ${path} failed: ${result.error.message}`);
    return result.value;
  }

  async newCode(): Promise<string> {
    return (await this.#call<PhonePairing>("/api/host/phone-pairing", "POST")).payload;
  }

  async newPastedCode(): Promise<Secret> {
    await mkdir(dirname(pastedLinkFile), { recursive: true });
    await writeFile(pastedLinkFile, await this.newCode(), { mode: 0o600 });
    return secrets.get(PASTED_LINK_SECRET);
  }

  clients(): Promise<readonly FactoryClient[]> {
    return this.#call<readonly FactoryClient[]>("/api/host/clients");
  }

  async decide(decision: "approve" | "deny"): Promise<FactoryClient> {
    const pending = (await this.clients()).filter(
      (client) => client.kind === "phone" && client.status === "pending",
    );
    if (pending.length !== 1)
      throw new Error(`Expected one pending phone, found ${String(pending.length)}.`);
    return this.#call<FactoryClient>(`/api/host/clients/${pending[0]!.id}/${decision}`, "POST");
  }
}

export const pairingTest = phone.extend<
  { freshPhone: void; openPairingLink: (link: string) => Promise<void> },
  { pairingHost: PairingHost }
>({
  pairingHost: [
    async ({ device, platform }, use) => {
      const { address, stop } = await startHost();
      const port = `tcp:${String(address.remotePort)}`;
      const adb = (...args: string[]) =>
        execFileSync("adb", ["-s", device.unstable_raw.deviceId, ...args], { stdio: "ignore" });
      if (platform === "android") adb("reverse", port, port);
      try {
        await use(new PairingHost(address.host));
      } finally {
        if (platform === "android") adb("reverse", "--remove", port);
        await rm(pastedLinkFile, { force: true });
        await stop();
      }
    },
    { scope: "worker" },
  ],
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
  freshPhone: [
    async ({ device }, use) => {
      await device.installApp(undefined, { reinstall: true });
      await use();
    },
    { auto: true },
  ],
});
