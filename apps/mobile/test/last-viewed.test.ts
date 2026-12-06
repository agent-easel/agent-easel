import assert from "node:assert/strict";
import { test } from "node:test";
import { groupInboxRuns } from "../src/runs/inbox-groups.ts";
import { LastViewed, type LastViewedDeps } from "../src/inbox/last-viewed.ts";
import { pairedWith, PhoneStorage } from "./support/phone-storage.ts";
import { daysAgo, NOW, settledRow } from "./support/run-navigation.ts";

const NOW_MS = Date.parse(NOW);
const RUN = "run-onboarding-copy";

const journal = (deps: Omit<LastViewedDeps, "now">) =>
  new LastViewed({ ...deps, now: () => NOW_MS });

const openedAgain = async (deps: Omit<LastViewedDeps, "now">) => {
  const reopened = journal(deps);
  await reopened.sync();
  return reopened.view;
};

await test("a phone that restarts still knows which Runs it viewed", async () => {
  // Arrange
  const storage = new PhoneStorage();
  const pairing = pairedWith("AA11");
  const before = journal({ local: storage, pairing });
  await before.sync();
  await before.mark(RUN, daysAgo(1, NOW));

  // Act
  const after = await openedAgain({ local: storage, pairing });

  // Assert
  assert.equal(after.at.get(RUN), daysAgo(1, NOW));
});

await test("another server the phone pairs with starts with nothing viewed", async () => {
  // Arrange
  const storage = new PhoneStorage();
  const atlas = pairedWith("AA11");
  const onAtlas = journal({ local: storage, pairing: atlas });
  await onAtlas.sync();
  await onAtlas.mark(RUN, daysAgo(1, NOW));

  // Act
  const onBeta = await openedAgain({ local: storage, pairing: pairedWith("BB22") });
  const backOnAtlas = await openedAgain({ local: storage, pairing: atlas });

  // Assert
  assert.equal(onBeta.at.has(RUN), false);
  assert.equal(backOnAtlas.at.get(RUN), daysAgo(1, NOW));
});

await test("an unpaired phone reads and keeps no Last viewed at all", async () => {
  // Arrange
  const storage = new PhoneStorage();
  const stored = journal({ local: storage, pairing: pairedWith("AA11") });
  await stored.sync();
  await stored.mark(RUN, daysAgo(1, NOW));

  // Act
  const unpaired = await openedAgain({ local: storage, pairing: pairedWith(null) });

  // Assert
  assert.equal(unpaired.at.size, 0);
});

await test("the phone stops storing views the New results window has already passed", async () => {
  // Arrange
  const storage = new PhoneStorage();
  const pairing = pairedWith("AA11");
  const phone = journal({ local: storage, pairing });
  await phone.sync();

  // Act
  await phone.mark("seen-before-the-window", daysAgo(9, NOW));
  await phone.mark("seen-yesterday", daysAgo(1, NOW));

  // Assert
  const after = await openedAgain({ local: storage, pairing });
  assert.deepEqual([...after.at.keys()], ["seen-yesterday"]);
});

await test("a Run opened right after the phone pairs with another server is viewed there", async () => {
  // Arrange
  const storage = new PhoneStorage();
  const pairing = pairedWith("AA11");
  const phone = journal({ local: storage, pairing });
  await phone.sync();
  await phone.mark("atlas-run", daysAgo(2, NOW));
  pairing.pairWith("BB22");

  // Act
  await phone.mark("beta-run", daysAgo(1, NOW));

  // Assert
  const onBeta = await openedAgain({ local: storage, pairing });
  const onAtlas = await openedAgain({ local: storage, pairing: pairedWith("AA11") });
  assert.deepEqual([...onBeta.at.keys()], ["beta-run"]);
  assert.equal(onAtlas.at.has("atlas-run"), true);
});

await test("a result that lands after the phone forgot it viewed the Run is still a New result", async () => {
  // Arrange
  const storage = new PhoneStorage();
  const pairing = pairedWith("AA11");
  const before = journal({ local: storage, pairing });
  await before.sync();
  await before.mark("settled", daysAgo(9, NOW));
  const restarted = journal({ local: storage, pairing });
  await restarted.sync();
  const run = settledRow("Merged the change.", { id: "settled", lastActivityAt: daysAgo(6, NOW) });
  const inbox = () =>
    groupInboxRuns([run], { now: NOW, lastViewedAt: (runId) => restarted.view.at.get(runId) });

  // Act
  const unseen = inbox();
  await restarted.mark("settled", NOW);

  // Assert
  assert.deepEqual(
    unseen.newResults.map((row) => row.id),
    ["settled"],
  );
  assert.deepEqual(inbox().newResults, []);
});
