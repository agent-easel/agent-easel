import type { IncomingMessage } from "node:http";
import { isIPv4 } from "node:net";
import { createInterface } from "node:readline";
import { shiftedClock } from "../../apps/backend/test/support/seed-clock.ts";
import { once } from "node:events";
import { renderSVG } from "uqr";
import { rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:https";
import { join } from "node:path";
import type { FactoryClient, PhonePairing } from "../../packages/contracts/src/index.ts";
import {
  parsePhonePairingLink,
  phonePairingLink,
} from "../../packages/domain-validation/src/index.ts";
import { ensureRemoteCertificate } from "../../apps/backend/src/remote-certificates.ts";
import {
  endingFlow,
  resultReported,
  workerAtWork,
} from "../../apps/backend/test/support/scenarios.ts";
import { startPhoneFixture } from "../../tests/support/phone-fixture.ts";
import { PHONE_RUNS, phoneRunSeed } from "../../tests/support/phone-world-shared.ts";

export async function startReviewerDemo(ip: string, offset = () => 0) {
  if (!isIPv4(ip) || !/^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
    throw new Error("Provide a private LAN IPv4 address.");
  const clock = shiftedClock(offset);
  const fixture = await startPhoneFixture("easel-review-", clock);
  const { server, home, context } = fixture;
  const closeFixture = async () => {
    await server.close();
    await rm(home, { recursive: true, force: true });
  };
  let listener: ReturnType<typeof createServer> | undefined;
  try {
    const { flow } = await endingFlow("optional")(context);
    const seed = PHONE_RUNS.find((run) => run.key === "onboarding-copy")!;
    const worker = await workerAtWork(context, phoneRunSeed(fixture.projectId, flow.id, seed));
    await resultReported(context, worker, { message: "Updated the Atlas welcome copy." });
    const remote = server.remoteAccess.address();
    const ca = server.remoteAccess.trustAnchor();
    if (!remote || !ca) throw new Error("Missing fixture listener");
    async function host<T>(path: string, method = "POST"): Promise<T> {
      const response = await fetch(`http://127.0.0.1:${server.address.port}/api/host/${path}`, {
        method,
        headers: { "X-Factory-Request": "1" },
      });
      const result = await response.json();
      if (!result.ok) throw new Error("Host operation failed");
      return result.value;
    }
    const tls = await ensureRemoteCertificate(join(home, "review"), { ips: [ip], dns: [] });
    const deadline = clock.currentTimeMillisUnsafe() + 30 * 60_000;
    const expired = () => clock.currentTimeMillisUnsafe() >= deadline;
    let pairingOperation: "renew" | IncomingMessage | undefined;
    const gateway = createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
      const path = req.url ?? "";
      const redeeming = req.method === "POST" && path === "/api/client-access/phone-pairing";
      if (
        expired() ||
        (redeeming && pairingOperation) ||
        !(
          (req.method === "GET" &&
            [
              "/api/protocol",
              "/api/client-access",
              "/api/run-navigation",
              `/api/runs/${worker.runId}`,
            ].includes(path)) ||
          redeeming ||
          (req.method === "POST" && path === "/api/client-access/disconnect")
        )
      ) {
        res.writeHead(403, { "content-type": "application/json" }).end(
          JSON.stringify({
            ok: false,
            error: {
              code: "forbidden",
              message:
                "Demo access is limited to viewing the sample Run during the review session.",
            },
          }),
        );
        return;
      }
      const headers: Record<string, string> = {};
      for (const name of [
        "authorization",
        "content-type",
        "x-factory-protocol",
        "x-factory-protocol-minimum",
        "x-factory-request",
      ]) {
        const value = req.headers[name];
        if (typeof value === "string") headers[name] = value;
      }
      if (redeeming) pairingOperation = req;
      const upstream = request(
        { hostname: "127.0.0.1", port: remote.port, ca, method: req.method, path, headers },
        (reply) => {
          if (pairingOperation === req) pairingOperation = undefined;
          res.writeHead(reply.statusCode ?? 502, {
            "content-type": "application/json",
            "cache-control": "no-store",
          });
          reply.pipe(res);
        },
      );
      req.on("close", () => {
        if (req.complete) return;
        if (pairingOperation === req) pairingOperation = undefined;
        upstream.destroy();
      });
      upstream.on("error", () => res.destroy());
      req.pipe(upstream);
    });
    async function issue() {
      const issued = await host<PhonePairing>("phone-pairing");
      const payload = parsePhonePairingLink(issued.payload);
      if (!payload) throw new Error("Missing pairing payload");
      return payload.token;
    }
    let token = await issue();
    listener = gateway;
    gateway.listen(0, ip);
    await once(gateway, "listening");
    const address = gateway.address();
    if (!address || typeof address === "string") throw new Error("Missing demo address");
    const qr = join(home, "pairing.svg");
    const link = () =>
      phonePairingLink({
        addresses: [`https://${ip}:${address.port}`],
        fingerprint: tls.fingerprint,
        token,
      });
    const publish = () =>
      writeFile(qr, renderSVG(link(), { border: 4, pixelSize: 6 }), { mode: 0o600 });
    await publish();
    return {
      qr,
      port: address.port,
      deadline,
      get link() {
        return link();
      },
      async renew() {
        if (expired()) throw new Error("Session expired");
        if (pairingOperation) throw new Error("Pairing operation in progress");
        pairingOperation = "renew";
        try {
          if ((await host<FactoryClient[]>("clients", "GET")).length)
            throw new Error("Reset after pairing");
          token = await issue();
          await publish();
        } finally {
          pairingOperation = undefined;
        }
      },
      anchor: tls.trustAnchor,
      async approve() {
        if (expired()) throw new Error("Session expired");
        const clients = await host<FactoryClient[]>("clients", "GET");
        const client = clients[0];
        if (clients.length !== 1 || client?.status !== "pending" || client.kind !== "phone")
          throw new Error("Expected one pending phone");
        await host(`clients/${client.id}/approve`);
        await rm(qr, { force: true });
      },
      async close() {
        gateway.close();
        gateway.closeAllConnections();
        await closeFixture();
      },
    };
  } catch (error) {
    listener?.close();
    await closeFixture();
    throw error;
  }
}

async function runConsole() {
  const demo = await startReviewerDemo(process.argv[2] ?? "");
  const input = createInterface({ input: process.stdin });
  const stop = () => input.close();
  const timeout = setTimeout(stop, demo.deadline - Date.now());
  input.on("SIGINT", stop);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    console.log("Open privately on this computer:", demo.qr);
    console.log(
      "Type approve when your phone is waiting, renew for a new QR before pairing, or quit to revoke and erase. Session ends in 30 minutes.",
    );
    for await (const command of input) {
      if (command.trim() === "quit") break;
      try {
        if (command.trim() === "approve") {
          await demo.approve();
          console.log("Approved.");
        } else if (command.trim() === "renew") {
          await demo.renew();
          console.log("Renewed. Reopen the private file.");
        } else console.log("Use approve, renew or quit.");
      } catch {
        console.error(
          "Could not complete the command. Approve only a waiting phone. Quit and restart to reset.",
        );
      }
    }
  } finally {
    clearTimeout(timeout);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    input.close();
    await demo.close();
  }
}

if (import.meta.main)
  await runConsole().catch(() => {
    console.error(
      "Demo failed. Check the private IPv4 address and prerequisites. Discard the disposable host before retrying.",
    );
    process.exitCode = 1;
  });
