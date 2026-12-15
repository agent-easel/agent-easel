import { expect } from "e2e";
import { detailSegment, openRunRow, phoneOnly } from "./support/mobile.ts";
import { questionTest as test } from "./support/phone-question.ts";

test(
  "an active Run needing input offers its T3 Code link until the question is answered",
  { ...phoneOnly, timeout: 300_000 },
  async ({ app, pairPhone, phoneQuestion, platform, screen }) => {
    await pairPhone();
    await openRunRow(screen, phoneQuestion.runTitle);
    const openT3 = screen.getByText(/^Open in T3 Code/);
    await expect(openT3).toBeVisible();
    await detailSegment(platform, screen, "Result").tap();
    await expect(screen.getByText("No result yet")).toBeVisible();
    await expect(screen.getByText("Needs input", { exact: true })).toBeVisible();
    await expect(openT3).toBeVisible();
    await app.screenshot("run-detail-needs-input");

    await phoneQuestion.answerQuestion();
    await expect(screen.getByText("Working", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(openT3).not.toBeVisible();
  },
);
