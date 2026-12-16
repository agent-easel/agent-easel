import { expect } from "e2e";
import {
  addPhotoToNewRunSheet,
  openNewRunSheet,
  openRunRow,
  detailSegment,
  phoneOnly,
  promptField,
  revealPhoneText,
  openPhoneList,
} from "./support/mobile.ts";
import { putPhotoInPhoneGallery } from "./support/phone-gallery.ts";
import { detailTest as test } from "./support/phone-detail.ts";
import { SWITCH_FLOW_NAME, SWITCH_PROJECT_NAME } from "./support/phone-detail-shared.ts";

const PROMPT = "Ship the New Run sheet from the phone";
const SHIPPED = "Fix the copy button";
const PROJECT_FLOW = "Shipped detail";
const REPLAYED_TITLE = "Copy the Run result to the phone's clipboard.";
const AGAIN_NOTE = "Starting again sends this Run's own prompt and image bytes again.";

const sheetTimeout = { ...phoneOnly, timeout: 420_000 };

test(
  "Start again replays the Run's prompt and re-stages the image bytes it was started with",
  sheetTimeout,
  async ({ app, pairPhone, phoneDetail, platform, screen }) => {
    await pairPhone();
    await openPhoneList(screen);
    const frozen = await phoneDetail.runTitled(SHIPPED);

    await openRunRow(screen, SHIPPED);
    await detailSegment(platform, screen, "Input").tap();
    await expect(screen.getByText(/Compare \[Image 1: settings-mock\.png\]/)).toBeVisible({
      timeout: 30_000,
    });
    expect(frozen?.digests).toHaveLength(1);
    const startAgain = await revealPhoneText(screen, /Start again with this input/);
    await expect(startAgain).toBeVisible();
    await app.screenshot("run-input-panel-image");

    await startAgain.tap();
    await expect(screen.getByText("New Run again").first()).toBeVisible({ timeout: 15_000 });
    await expect(screen.getByDisplayValue(/Copy the Run result/).first()).toBeVisible();
    await expect(await revealPhoneText(screen, "Add image (1)")).toBeVisible();
    await expect(await revealPhoneText(screen, AGAIN_NOTE)).toBeVisible();
    await app.screenshot("new-run-again-sheet");

    await screen.getByText("✓").first().tap();
    await expect(screen.getByText(REPLAYED_TITLE).first()).toBeVisible({ timeout: 60_000 });
    const replayed = await phoneDetail.runTitled(REPLAYED_TITLE);
    expect(replayed?.id).not.toBe(frozen?.id);
    expect(replayed?.digests).toEqual(frozen?.digests);
    expect(await phoneDetail.countRunsWithTitle(REPLAYED_TITLE)).toBe(1);
    await app.screenshot("new-run-again-started-detail");
  },
);

test(
  "New Run keeps its prompt and photo across a Project switch and requires a compatible Flow",
  sheetTimeout,
  async ({ app, device, pairPhone, phoneDetail, platform, screen }) => {
    await putPhotoInPhoneGallery(platform, device.unstable_raw.deviceId, phoneDetail.photoPath);
    await pairPhone();
    await openPhoneList(screen);
    await openNewRunSheet(platform, screen);

    await expect(screen.getByText("FLOW")).toBeVisible();
    await expect(screen.getByText("Correction review").first()).toBeVisible();
    await expect(screen.getByText(/New repository/).first()).toBeVisible();
    await expect(promptField(screen)).toBeVisible();
    await expect(await revealPhoneText(screen, "Add image")).toBeVisible();
    await expect(screen.getByText(AGAIN_NOTE)).toBeHidden();
    await app.screenshot("new-run-sheet");
    await (await revealPhoneText(screen, PROJECT_FLOW, "up")).tap();

    await addPhotoToNewRunSheet(platform, screen);
    await screen.scrollUntilVisible(promptField(screen), { direction: "up" });
    await promptField(screen).fill(PROMPT);
    await app.screenshot("new-run-sheet-filled");
    await (await revealPhoneText(screen, "New repository", "up")).tap();
    await (await revealPhoneText(screen, SWITCH_PROJECT_NAME)).tap();
    await expect(screen.getByText(PROJECT_FLOW).first()).toBeHidden();
    await expect(await revealPhoneText(screen, SWITCH_FLOW_NAME, "up")).toBeVisible();
    await screen.getByText("✓").first().tap();
    await expect(screen.getByText("New Run").first()).toBeVisible();
    expect(await phoneDetail.runTitled(PROMPT)).toBeUndefined();
    expect(await phoneDetail.runTitled(PROMPT, phoneDetail.switchedProjectId)).toBeUndefined();
    await (await revealPhoneText(screen, SWITCH_FLOW_NAME, "up")).tap();
    await screen.getByText("✓").first().tap();

    await expect(screen.getByText(PROMPT).first()).toBeVisible({ timeout: 60_000 });
    const started = await phoneDetail.runTitled(PROMPT, phoneDetail.switchedProjectId);
    expect(started?.flowName).toBe(SWITCH_FLOW_NAME);
    expect(started?.input).toContain(PROMPT);
    expect(started?.digests).toEqual([phoneDetail.photoDigest]);
    expect(await phoneDetail.stagedImageStatus(phoneDetail.photoDigest)).toBe(200);
    await app.screenshot("new-run-started-detail");
  },
);
