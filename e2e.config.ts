import type { E2EConfig } from "e2e";
import { mobile } from "@e2e-dev/mobile";
import { web } from "@e2e-dev/web";
import { PASTED_LINK_SECRET, readPastedLink } from "./tests/support/phone-pairing-shared.ts";

const phone = {
  bundleId: "app.agenteasel.mobile",
  ios: {
    device: process.env.E2E_IOS_DEVICE,
    appPath: "apps/mobile/.nitro/build/Build/Products/Release-iphonesimulator/NitroUI.app",
  },
  android: {
    device: process.env.E2E_ANDROID_DEVICE,
    appPath: "apps/mobile/android/app/build/outputs/apk/release/app-release.apk",
  },
};

export default {
  tests: "tests/*.e2e.ts",
  workers: 1,
  ...(phone.ios.device ? { launchTimeout: 120_000 } : {}),
  secrets: { [PASTED_LINK_SECRET]: readPastedLink },
  targets: [
    {
      name: "web",
      engine: web(),
      app: {
        url: `http://127.0.0.1:${process.env.E2E_FIXTURE_PORT ?? "0"}`,
        command: {
          executable: "node",
          args: ["--conditions=factory-source", "tests/support/server.ts"],
          env: { PORT: "{port}" },
          log: process.env.E2E_FIXTURE_LOG ?? ".e2e/logs/fixture.log",
        },
        // The result reader's Copy Markdown is read back from the clipboard.
        permissions: { "clipboard-read": "grant", "clipboard-write": "grant" },
      },
    },
    {
      name: "ios",
      engine: mobile({ platform: "ios", device: phone.ios.device }),
      app: { bundleId: phone.bundleId, appPath: phone.ios.appPath },
    },
    {
      name: "android",
      engine: mobile({ platform: "android", device: phone.android.device }),
      app: { bundleId: phone.bundleId, appPath: phone.android.appPath },
    },
  ],
} satisfies E2EConfig;
