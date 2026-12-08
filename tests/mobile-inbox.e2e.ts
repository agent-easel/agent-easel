import { expect } from "e2e";
import {
  closePhoneApp,
  openPhoneApp,
  openRunRow,
  phoneOnly,
  revealPhoneText,
} from "./support/mobile.ts";
import { worldTest as test } from "./support/phone-world.ts";

const ASKING = "Agent asked about empty-state wording";
const WORKING = "Diagnostic log export";
const SETTLED = "Clearer onboarding copy";
const STOPPED = "Search result filters";

test(
  "the phone remembers a Run it viewed across an app restart",
  { ...phoneOnly, timeout: 300_000 },
  async ({ app, device, pairPhone, platform, screen }) => {
    await pairPhone();
    await expect(screen.getByText("NEW RESULTS · 1")).toBeVisible({ timeout: 60_000 });

    await openRunRow(screen, SETTLED);

    await closePhoneApp(device, platform);
    await openPhoneApp(app, platform);

    await expect(screen.getByText("NEEDS YOU · 1")).toBeVisible({ timeout: 60_000 });
    await expect(screen.getByText("NEW RESULTS")).toBeHidden();
    await expect(screen.getByText(SETTLED)).toBeHidden();

    await screen.getByRole("tab", { name: "Runs" }).tap();
    await expect(screen.getByText(SETTLED)).toBeVisible();
  },
);

test(
  "the Inbox groups its Runs by what each one asks for",
  { ...phoneOnly, timeout: 300_000 },
  async ({ pairPhone, screen }) => {
    await pairPhone();

    await expect(screen.getByText("NEEDS YOU · 1")).toBeVisible();
    await expect(screen.getByText("WORKING · 1")).toBeVisible();
    await expect(screen.getByText("NEW RESULTS · 1")).toBeVisible();
    await expect(screen.getByText(ASKING)).toBeVisible();
    await expect(screen.getByText(WORKING)).toBeVisible();
    await expect(screen.getByText(SETTLED)).toBeVisible();
    await expect(screen.getByText("EASEL-").first()).toBeVisible();
    await expect(screen.getByText("Needs input").first()).toBeVisible();
    await expect(screen.getByText(STOPPED)).toBeHidden();
  },
);

test(
  "a Run the computer finishes arrives in New results on its own",
  { ...phoneOnly, timeout: 300_000 },
  async ({ pairPhone, phoneWorld, screen }) => {
    await pairPhone();
    await expect(screen.getByText("WORKING · 1")).toBeVisible();

    await phoneWorld.finishRun("diagnostic-log", "Merged the log export as PR #42.");

    await expect(screen.getByText("NEW RESULTS · 2")).toBeVisible({ timeout: 60_000 });
    await expect(screen.getByText("WORKING · 1")).toBeHidden();
  },
);

test(
  "a Run row opens that Run's detail",
  { ...phoneOnly, timeout: 300_000 },
  async ({ pairPhone, screen }) => {
    await pairPhone();

    await openRunRow(screen, SETTLED);
    await expect(screen.getByText("Entry worker")).toBeVisible();
  },
);

test(
  "the Runs tab lists every Run, and its search finds the one the Inbox dropped",
  { ...phoneOnly, timeout: 300_000 },
  async ({ pairPhone, platform, screen }) => {
    await pairPhone();

    await screen.getByRole("tab", { name: "Runs" }).tap();
    await expect(screen.getByText(ASKING)).toBeVisible();
    await expect(await revealPhoneText(screen, STOPPED)).toBeVisible();

    if (platform === "ios") await screen.getByRole("tab", { name: "Search" }).tap();
    else await screen.getByRole("button", { name: "Search" }).tap();

    await screen.getByPlaceholder("Title, Flow or EASEL-N").fill("filters");
    await expect(screen.getByText("EASEL-")).toHaveCount(1);
    await expect(screen.getByText(STOPPED)).toBeVisible();
    await expect(screen.getByText(ASKING)).toBeHidden();
  },
);
