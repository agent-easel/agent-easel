import {
  endingFlow,
  resultReported,
  settled,
  singleWorkerFlow,
  workerAtWork,
  workerHandle,
  workingReportedIdle,
} from "../../apps/backend/test/support/scenarios.ts";
import {
  announcePhoneFixture,
  startPhoneControl,
  startPhoneFixture,
  stopPhoneFixture,
} from "./phone-fixture.ts";
import { requireSuccess } from "../../scripts/dev/seed-support.ts";
import { PHONE_RUNS, phoneRunSeed } from "./phone-world-shared.ts";

const fixture = await startPhoneFixture("factory-phone-world-");
const { factory, context } = fixture;
const { flow } = await endingFlow("optional")(context);
const { flow: quietFlow } = await singleWorkerFlow(context);

const keys: Record<string, string> = {};
for (const seed of PHONE_RUNS) {
  const seededInto = seed.state === "stopped" ? quietFlow : flow;
  const worker = await workerAtWork(context, phoneRunSeed(fixture.projectId, seededInto.id, seed));
  keys[seed.key] = worker.runId;
  if (seed.state === "asking")
    await workingReportedIdle(context, worker, "Which label should the button use?");
  if (seed.state === "settled")
    await resultReported(context, worker, { message: "Merged the change; PR #41 is closed." });
  if (seed.state === "stopped") await settled(context, await resultReported(context, worker, {}));
}

const control = await startPhoneControl(keys, async (runId, body) => {
  const worker = workerHandle(context, requireSuccess(await factory.getRun(runId)), "worker");
  await resultReported(context, worker, {
    message: body.message ?? "Merged the change; the branch is clean.",
  });
});
announcePhoneFixture(
  "phone-world-host ready ",
  fixture.server,
  control,
  keys,
  "The phone world's remote access listener did not start.",
);
stopPhoneFixture(fixture, control, "Phone world shutdown failed.");
