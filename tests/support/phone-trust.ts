import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { remoteFactory } from "./fixture/remote-access.ts";

const ANDROID_CERTIFICATE = "/sdcard/Download/agenteasel-fixture-ca.pem";

const { values } = parseArgs({
  options: { ios: { type: "string" }, android: { type: "string" } },
});
const run = (command: string, args: readonly string[]) =>
  execFileSync(command, args, { stdio: ["ignore", "ignore", "inherit"] });

const factory = await remoteFactory();
const address = factory.server.remoteAccess.address();
if (!address) throw new Error("The fixture's remote access listener did not start.");
const certificate = resolve(".e2e/phone-trust/factory-ca.pem");
await mkdir(dirname(certificate), { recursive: true });
await writeFile(certificate, factory.anchor);

if (values.ios) run("xcrun", ["simctl", "keychain", values.ios, "add-root-cert", certificate]);
if (values.android) {
  run("adb", ["-s", values.android, "reverse", `tcp:${address.port}`, `tcp:${address.port}`]);
  run("adb", ["-s", values.android, "push", certificate, ANDROID_CERTIFICATE]);
}

console.log(
  JSON.stringify(
    {
      probe: `https://127.0.0.1:${address.port}/api/protocol`,
      certificate,
      fingerprint: new X509Certificate(factory.anchor).fingerprint256,
      androidCertificate: values.android ? ANDROID_CERTIFICATE : null,
    },
    null,
    2,
  ),
);

async function stop() {
  if (values.android)
    run("adb", ["-s", values.android, "reverse", "--remove", `tcp:${address!.port}`]);
  await factory.close();
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void stop().catch((cause: unknown) => {
      process.stderr.write(
        `${new Error("Phone trust fixture shutdown failed.", { cause }).stack}\n`,
      );
      process.exit(1);
    });
  });
