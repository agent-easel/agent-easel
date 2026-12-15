import { endingFlow, observeFor, workerAtWork } from "../../apps/backend/test/support/scenarios.ts";
import {
  announcePhoneFixture,
  startPhoneControl,
  startPhoneFixture,
  stopPhoneFixture,
} from "./phone-fixture.ts";
import { phoneRunSeed } from "./phone-world-shared.ts";

const fixture = await startPhoneFixture("factory-phone-question-");
const { context, projectId, server, t3 } = fixture;
const { flow } = await endingFlow("optional")(context);
const seed = {
  key: "question",
  title: "Check diagnostic permissions",
  prompt: "Check permission to export the diagnostic log.",
  state: "working",
} as const;
const question = await workerAtWork(context, phoneRunSeed(projectId, flow.id, seed));
t3.threads.recordThreadFacts(question.threadId, { pendingRequestCount: 1 });
await observeFor("observe the phone fixture question", context, question.runId, (run) =>
  run.attention.some((matter) => matter.kind === "native-request" && matter.settledAt === null),
);

const runs = { question: question.runId };
const control = await startPhoneControl(runs, async (runId) => {
  t3.threads.recordThreadFacts(question.threadId, { pendingRequestCount: 0 });
  await observeFor("observe the phone fixture answer", context, runId, (run) =>
    run.attention.some((matter) => matter.kind === "native-request" && matter.settledAt !== null),
  );
});
announcePhoneFixture(
  "phone-question-host ready ",
  server,
  control,
  runs,
  "The phone question host's remote access listener did not start.",
  { runTitle: seed.title },
);
stopPhoneFixture(fixture, control, "Phone question host shutdown failed.");
