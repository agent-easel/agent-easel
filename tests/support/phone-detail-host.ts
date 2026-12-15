import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FlowGraphInput, PromptSegment } from "../../packages/contracts/src/index.ts";
import {
  agentBlock,
  blockExit,
  changesRequested,
  controlledExecution,
  correctionReviewFlow,
  connection,
  flowInput,
  launchedWorkers,
  joinBlock,
  observeFor,
  repositoryFactsObserved,
  resultReleasedToHumanReview,
  resultReported,
  nextSend,
  sentTurnBegins,
  settleUnresolved,
  settled,
  sha256Hex,
  solidPng,
  workingReported,
  workerAtWork,
  type WorkerHandle,
} from "../../apps/backend/test/support/scenarios.ts";
import { ending, subflowBlock, toEnding } from "../../apps/backend/test/support/subflow.ts";
import { requireSuccess } from "../../scripts/dev/seed-support.ts";
import {
  DETAIL_READY,
  DETAIL_RUNS,
  SWITCH_FLOW_NAME,
  SWITCH_PROJECT_NAME,
} from "./phone-detail-shared.ts";
import {
  announcePhoneFixture,
  startPhoneControl,
  startPhoneFixture,
  stopPhoneFixture,
} from "./phone-fixture.ts";

const at = (x: number, y: number) => ({ x, y });

const fixture = await startPhoneFixture("factory-phone-detail-");
const { factory, projectId, t3, context } = fixture;

const detailAgent = requireSuccess(
  await factory.createAgent({
    name: "Detail worker",
    prompt: "Follow repository instructions.",
    execution: controlledExecution(t3.connection.environmentId),
    exits: [blockExit("done", "Done", "Completed"), blockExit("revise", "Revise", "Needs a pass")],
  }),
);

const panel = requireSuccess(
  await factory.createFlow({
    name: "Security panel",
    projectId,
    graph: {
      flowInput: flowInput("security"),
      blocks: [agentBlock("security", "Security reviewer", detailAgent.id, at(200, 0))],
      connections: [toEnding("security", "done", "approved")],
      finish: { position: at(400, 0), endings: [ending("approved", "Approved")] },
    } satisfies FlowGraphInput,
  }),
);

const reviewFlow = requireSuccess(
  await factory.createFlow({
    name: "Detail review",
    projectId,
    graph: {
      flowInput: flowInput("worker"),
      blocks: [
        agentBlock("worker", "Entry worker", detailAgent.id),
        agentBlock("design", "Design review", detailAgent.id, at(300, 0)),
        subflowBlock("panel", "Security panel", panel.id, at(300, 220)),
        joinBlock("merge", "Merge approvals", at(600, 110)),
        agentBlock("notes", "Release notes", detailAgent.id, at(800, 110)),
      ],
      connections: [
        connection("worker", "done", "design"),
        connection("worker", "done", "panel"),
        connection("design", "done", "merge"),
        connection("panel", "approved", "merge"),
        connection("merge", "output", "notes"),
        toEnding("notes", "done", "shipped"),
      ],
      finish: { position: at(1000, 110), endings: [ending("shipped", "Shipped")] },
    } satisfies FlowGraphInput,
  }),
);

const oneWorkerFlow = async (name: string, ownerProjectId = projectId) =>
  requireSuccess(
    await factory.createFlow({
      name,
      projectId: ownerProjectId,
      graph: {
        flowInput: flowInput("worker"),
        blocks: [agentBlock("worker", "Entry worker", detailAgent.id)],
        connections: [toEnding("worker", "done", "shipped")],
        finish: { position: at(300, 0), endings: [ending("shipped", "Shipped")] },
      } satisfies FlowGraphInput,
    }),
  );

const shippedFlow = await oneWorkerFlow("Shipped detail");
const quietFlow = await oneWorkerFlow("Quiet detail");
const switchWorkspaceRoot = join(fixture.home, "orion");
t3.projects.catalog.push({
  projectId: "orion",
  title: SWITCH_PROJECT_NAME,
  workspaceRoot: switchWorkspaceRoot,
  available: true,
});
const switchedProject = requireSuccess(await factory.recheckProjects()).projects.find(
  (project) => project.workspaceRoot === switchWorkspaceRoot,
);
if (!switchedProject) throw new Error("The phone detail host could not add the second Project.");
await oneWorkerFlow(SWITCH_FLOW_NAME, switchedProject.id);
requireSuccess(await factory.selectProject({ id: projectId }));

const mockImage = solidPng(210, 120, 40);
const phonePhoto = solidPng(40, 180, 90);
const photoPath = join(fixture.home, "phone-photo.png");
await writeFile(photoPath, phonePhoto);
const imageManifest = {
  imageId: "image-1",
  sha256: sha256Hex(mockImage),
  name: "settings-mock.png",
  mimeType: "image/png" as const,
  sizeBytes: mockImage.byteLength,
};
requireSuccess(
  await factory.stageRunImage(imageManifest.sha256, {
    mimeType: "image/png",
    data: mockImage,
  }),
);

const startOf = (key: string, flowId: string, withImage: boolean) => {
  const seed = DETAIL_RUNS[key]!;
  const segments: PromptSegment[] = [{ type: "text", text: seed.prompt }];
  if (withImage)
    segments.push({ type: "text", text: "\n\nCompare " }, { type: "image", imageId: "image-1" });
  return {
    requestId: `phone-detail:${key}`,
    projectId,
    flowId,
    segments,
    images: withImage ? [imageManifest] : [],
    title: seed.title,
    titleProvenance: "automatic" as const,
    createdAt: new Date().toISOString(),
  };
};

const PARENT_BLOCKS = ["worker", "design", "panel", "merge", "notes"];
const requireWorker = (workers: readonly WorkerHandle[], is: (worker: WorkerHandle) => boolean) => {
  const found = workers.find(is);
  if (!found) throw new Error("The Run has no such launched worker.");
  return found;
};

const review = await workerAtWork(context, startOf("review", reviewFlow.id, false));
await resultReported(context, review, { message: "Both lanes are open.", exit: "done" });
const { workers: lanes } = await launchedWorkers(context, review.runId);
const design = requireWorker(lanes, (worker) => worker.flowBlockId === "design");
const reviewer = requireWorker(lanes, (worker) => !PARENT_BLOCKS.includes(worker.flowBlockId));
await workingReported(context, design, "Waiting for the design sign-off.");
await resultReported(context, design, { message: "Design signed off.", exit: "done" });
await observeFor(
  "hold one arrival at the Join",
  context,
  review.runId,
  (run) => (run.joins[0]?.arrived ?? 0) >= 1,
);
await workingReported(context, reviewer, "Reading the diff for secrets.");

const { flow: correctionFlow } = await correctionReviewFlow(context);
const secondPass = await workerAtWork(context, startOf("secondPass", correctionFlow.id, false));
await resultReported(context, secondPass, { message: "The first pass is in." });
const pendingReview = await resultReleasedToHumanReview(context, secondPass);
const requested = changesRequested(
  context,
  pendingReview,
  secondPass,
  "Tighten the second line of the empty state.",
);
await nextSend(context);
const secondVisit = sentTurnBegins(context, secondPass);
await workingReported(context, secondVisit, "Taking the second pass over the copy.");
await requested;

const shipped = await workerAtWork(context, startOf("shipped", shippedFlow.id, true));
await repositoryFactsObserved(context, shipped, {
  branch: "fix/copy-button",
  pullRequests: [
    {
      host: "github.com",
      repository: "example/atlas",
      number: 41,
      url: "https://github.com/example/atlas/pull/41",
      state: "merged",
    },
  ],
});
await resultReported(context, shipped, {
  message: "Merged as https://github.com/example/atlas/pull/41.",
});
await settled(context, shipped);

const quiet = await workerAtWork(context, startOf("quiet", quietFlow.id, false));
await workingReported(context, quiet, "Waiting on the design sign-off that never came.");
await settleUnresolved(context, quiet);

const question = await workerAtWork(context, startOf("pendingQuestion", quietFlow.id, false));
t3.threads.recordThreadFacts(question.threadId, { pendingRequestCount: 1 });
await observeFor("observe the phone fixture question", context, question.runId, (run) =>
  run.attention.some((matter) => matter.kind === "native-request" && matter.settledAt === null),
);

const runs: Readonly<Record<string, string>> = {
  review: review.runId,
  secondPass: secondPass.runId,
  shipped: shipped.runId,
  quiet: quiet.runId,
  pendingQuestion: question.runId,
};

const control = await startPhoneControl(
  runs,
  async (runId, body) => {
    if (!body.title) throw new Error("The rename needs a title.");
    requireSuccess(await factory.renameRun(runId, { title: body.title }));
  },
  {
    async answerQuestion() {
      t3.threads.recordThreadFacts(question.threadId, { pendingRequestCount: 0 });
      await observeFor("observe the phone fixture answer", context, question.runId, (run) =>
        run.attention.some(
          (matter) => matter.kind === "native-request" && matter.settledAt !== null,
        ),
      );
    },
  },
);
announcePhoneFixture(
  DETAIL_READY,
  fixture.server,
  control,
  runs,
  "The phone detail host's remote access listener did not start.",
  {
    photoPath,
    photoDigest: sha256Hex(phonePhoto),
    projectId,
    switchedProjectId: switchedProject.id,
  },
);
stopPhoneFixture(fixture, control, "Phone detail host shutdown failed.");
