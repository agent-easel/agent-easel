import type { Screen } from "e2e";
import { expect } from "e2e";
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

const detailProgressSegment = (screen: Screen) =>
  screen
    .getByRole("tab", { name: "Progress" })
    .or(screen.getByRole("radio", { name: "Progress" }))
    .first();

export const openRunRow = async (screen: Screen, title: string) => {
  await expect(screen.getByText(title).first()).toBeVisible({ timeout: 30_000 });
  const progress = detailProgressSegment(screen);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await screen.getByText(title).first().tap();
    const opened = await progress.waitFor({ timeout: 8_000 }).then(
      () => true,
      () => false,
    );
    if (opened) return;
  }
  throw new Error(`Tapping the Run ${title} never opened its detail on the phone.`);
};

export const detailSegment = (platform: string, screen: Screen, name: string) =>
  screen.getByRole(platform === "ios" ? "tab" : "radio", { name });

export const backFromDetail = async (screen: Screen) => {
  const control = screen
    .getByTestId("BackButton")
    .or(screen.getByRole("button", { name: "Back" }))
    .first();
  await control.tap();
  await expect(detailProgressSegment(screen)).toBeVisible({ timeout: 30_000 });
};
