import { expect } from "e2e";
import { backFromDetail, detailSegment, openRunRow, phoneOnly } from "./support/mobile.ts";
import { detailTest as test } from "./support/phone-detail.ts";

const REVIEW = "Add the Run detail";
const SECOND_PASS = "Polish the empty state";
const SHIPPED = "Fix the copy button";
const QUIET = "Drop the stale banner";
const RENAMED = "Renamed while the phone was watching";

const detailTimeout = { ...phoneOnly, timeout: 300_000 };

test(
  "Run detail Progress shows every visit, the parallel lanes, the Join and the Subflow drill-in",
  detailTimeout,
  async ({ app, pairPhone, screen }) => {
    await pairPhone();
    await openRunRow(screen, REVIEW);

    await expect(screen.getByText(/^Detail review · .* · started /)).toBeVisible({
      timeout: 30_000,
    });
    await expect(screen.getByText("Entry worker")).toBeVisible();
    await expect(screen.getByText("PARALLEL · 2 BRANCHES")).toBeVisible();
    await expect(screen.getByText("Design review")).toBeVisible();
    await expect(screen.getByText("Merge approvals")).toBeVisible();
    await expect(screen.getByText("1 of 2 arrived")).toBeVisible();

    await app.screenshot("run-detail-progress");
    await screen.getByText("Security panel").first().tap();
    await expect(screen.getByText("SUBFLOW")).toBeVisible({ timeout: 30_000 });
    await expect(screen.getByText("Security reviewer")).toBeVisible();
    await expect(screen.getByText(/^Visit 1/)).toBeVisible();

    await app.screenshot("run-detail-subflow-visit");
    await backFromDetail(screen);
    await expect(screen.getByText("Merge approvals").last()).toBeVisible({ timeout: 30_000 });
  },
);

test(
  "Run detail Result copies the shipped result, and Input lists its prompt and image",
  detailTimeout,
  async ({ app, pairPhone, platform, screen }) => {
    await pairPhone();
    await openRunRow(screen, SHIPPED);

    await detailSegment(platform, screen, "Result").tap();
    await expect(screen.getByText(/^Shipped detail · .* · settled /)).toBeVisible({
      timeout: 30_000,
    });
    await expect(screen.getByText(/Merged as .*pull\/41/)).toBeVisible();
    await expect(screen.getByText("#41 · merged")).toBeVisible();
    await expect(screen.getByText("fix/copy-button")).toBeVisible();
    await expect(screen.getByText(/Open in T3 Code/)).toBeVisible();
    await screen.getByText("Copy", { exact: true }).tap();
    await expect(screen.getByText("Copied")).toBeVisible();

    await app.screenshot("run-detail-result");
    await detailSegment(platform, screen, "Input").tap();
    await expect(screen.getByText("PROMPT")).toBeVisible({ timeout: 30_000 });
    await expect(screen.getByText(/Compare \[Image 1: settings-mock\.png\]/)).toBeVisible();
    await expect(screen.getByText("Image 1: settings-mock.png").last()).toBeVisible();
    await expect(screen.getByText(/Start again with this input/)).toBeVisible();
    await app.screenshot("run-detail-input");
  },
);

test(
  "Run detail Result says so when a Run never reached an Ending",
  detailTimeout,
  async ({ pairPhone, platform, screen }) => {
    await pairPhone();
    await openRunRow(screen, QUIET);

    await detailSegment(platform, screen, "Result").tap();
    await expect(screen.getByText(/^Quiet detail · .* · started /)).toBeVisible({
      timeout: 30_000,
    });
    await expect(screen.getByText("No result")).toBeVisible();
    await expect(screen.getByText("The Run ended without reaching an ending.")).toBeVisible();
  },
);

test(
  "a Run sent back for a second pass shows that visit on the phone",
  detailTimeout,
  async ({ pairPhone, platform, screen }) => {
    await pairPhone();
    await openRunRow(screen, SECOND_PASS);

    await expect(screen.getByText(/^Correction review · .* · started /)).toBeVisible({
      timeout: 30_000,
    });
    await expect(screen.getByText("2nd visit")).toBeVisible();
    await expect(screen.getByText(/Request changes/).first()).toBeVisible();

    await detailSegment(platform, screen, "Result").tap();
    await expect(screen.getByText("No endings")).toBeVisible();
  },
);

test(
  "an open Run detail takes a rename made on the computer without being told to",
  detailTimeout,
  async ({ pairPhone, phoneDetail, screen }) => {
    await pairPhone();
    await openRunRow(screen, REVIEW);

    await phoneDetail.renameRun("review", RENAMED);

    await expect(screen.getByText(RENAMED).last()).toBeVisible({ timeout: 90_000 });
  },
);
