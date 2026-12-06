import { test as device } from "@e2e-dev/mobile";

export const test = device.extend<object, { phoneBuild: void }>({
  phoneBuild: [
    async ({ device }, use) => {
      await device.installApp(undefined, { reinstall: true });
      await use();
    },
    { scope: "worker", auto: true },
  ],
});

export const phoneOnly = { platforms: ["ios", "android"] };
