import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import type { FlowDraft, RunImage } from "@agent-easel/contracts";
import {
  openingChoice,
  projectChoice,
  readyFlows,
  startAgainDraft,
  startSegments,
  startRequestOf,
  type StartDraft,
  type StartOffer,
} from "../src/runs/start-draft.ts";
import { detailRun } from "./support/run-detail.ts";

const IMAGE: RunImage = {
  imageId: "image-1",
  sha256: "b".repeat(64),
  name: "sheet-mock.png",
  mimeType: "image/png",
  sizeBytes: 512,
};

const flow = (id: string, name: string, projectId: string | null, ready: boolean): FlowDraft => ({
  id,
  name,
  projectId,
  revision: 3,
  createdAt: "2026-12-06T13:00:00.000Z",
  updatedAt: "2026-12-06T13:00:00.000Z",
  workspace: { mode: "checkout" },
  graph: {
    flowInput: { targetBlockIds: [], position: { x: 0, y: 0 } },
    blocks: [],
    connections: [],
    finish: { position: { x: 0, y: 0 }, endings: [] },
  },
  readiness: { ready, issues: ready ? [] : [{ code: "empty", path: "graph", message: "Empty." }] },
});

const FLOWS: readonly FlowDraft[] = [
  flow("global-ready", "Spec → Ship", null, true),
  flow("global-draft", "Half-drawn", null, false),
  flow("project-ready", "Bug fix", "project-1", true),
  flow("other-project", "Someone else's", "project-2", true),
  flow("project-draft", "Rough pass", "project-1", false),
];

const draft = (overrides: Partial<StartDraft> = {}): StartDraft => ({
  projectId: "project-1",
  flowId: "global-ready",
  prompt: "Write the changelog entry.",
  images: [],
  ...overrides,
});

test("the Flow chips offer only ready Flows the Project may place", () => {
  // Act
  const choices = readyFlows(FLOWS, "project-1");

  // Assert
  assert.deepEqual(
    choices.map((choice) => `${choice.id} ${choice.name}`),
    ["global-ready Spec → Ship", "project-ready Bug fix"],
  );
});

test("with no Project every global ready Flow is still offered", () => {
  // Act
  const choices = readyFlows(FLOWS, "");

  // Assert
  assert.deepEqual(
    choices.map((choice) => choice.id),
    ["global-ready"],
  );
});

test("a Start request names the Flow, Project and prompt the draft holds", () => {
  // Act
  const request = startRequestOf(draft(), {
    requestId: "draft-1",
    createdAt: "2026-12-07T09:00:00.000Z",
  });

  // Assert
  assert.deepEqual(request, {
    requestId: "draft-1",
    projectId: "project-1",
    flowId: "global-ready",
    segments: [{ type: "text", text: "Write the changelog entry." }],
    images: [],
    title: "Write the changelog entry.",
    titleProvenance: "automatic",
    createdAt: "2026-12-07T09:00:00.000Z",
  });
});

test("attached images follow the prompt text in manifest order", () => {
  // Act
  const request = startRequestOf(
    draft({ images: [IMAGE, { ...IMAGE, imageId: "image-2", sha256: "c".repeat(64) }] }),
    { requestId: "draft-2", createdAt: "2026-12-07T09:00:00.000Z" },
  );

  // Assert
  assert.deepEqual(request.segments, [
    { type: "text", text: "Write the changelog entry." },
    { type: "text", text: "\n\n" },
    { type: "image", imageId: "image-1" },
    { type: "image", imageId: "image-2" },
  ]);
  assert.deepEqual(
    request.images.map((image) => image.imageId),
    ["image-1", "image-2"],
  );
});

test("the automatic title is the prompt's first line, trimmed", () => {
  // Act
  const request = startRequestOf(draft({ prompt: "\n  Ship the sheet  \nsecond line" }), {
    requestId: "draft-3",
    createdAt: "2026-12-07T09:00:00.000Z",
  });

  // Assert
  assert.equal(request.title, "Ship the sheet");
  assert.equal(request.titleProvenance, "automatic");
});

test("Start again prefills the Flow, Project, prompt and images the Run froze", () => {
  // Arrange
  const run = detailRun({
    flowId: "project-ready",
    flowName: "Bug fix",
    segments: [{ type: "text", text: "Copy the Run result to the clipboard." }],
    images: [IMAGE],
  });

  // Act
  const prefill = startAgainDraft(run);

  // Assert
  assert.deepEqual(prefill, {
    projectId: "project",
    flowId: "project-ready",
    prompt: "Copy the Run result to the clipboard.",
    images: [IMAGE],
  });
});

test("Start again hands back the prompt text without its image references", () => {
  const run = detailRun({
    segments: [
      { type: "text", text: "Compare the two." },
      { type: "text", text: "\n\n" },
      { type: "image", imageId: "image-1" },
    ],
    images: [IMAGE],
  });

  // Act
  const prefill = startAgainDraft(run);

  // Assert
  assert.equal(prefill.prompt, "Compare the two.");
  assert.deepEqual(prefill.images, [IMAGE]);
  assert.deepEqual(startSegments(prefill.prompt, prefill.images), run.segments);
});

const OFFER: StartOffer = {
  flows: FLOWS,
  projects: [
    { id: "project-1", name: "agent-easel" },
    { id: "project-2", name: "other" },
  ],
  selectedProjectId: "project-2",
};

test("without a draft the sheet opens on the host's Project and its first ready Flow", () => {
  // Act
  const opening = openingChoice({
    ...OFFER,
    flows: FLOWS.filter((flow) => flow.projectId !== null),
  });

  // Assert
  assert.deepEqual(opening, { projectId: "project-2", flowId: "other-project" });
});

test("a draft keeps its own Project and Flow while this host still offers them", () => {
  // Act
  const opening = openingChoice(OFFER, draft({ flowId: "project-ready" }));

  // Assert
  assert.deepEqual(opening, { projectId: "project-1", flowId: "project-ready" });
});

test("a draft whose Flow stopped being ready opens on another Flow of its Project", () => {
  // Act
  const opening = openingChoice(OFFER, draft({ flowId: "project-draft" }));

  // Assert
  assert.deepEqual(opening, { projectId: "project-1", flowId: "global-ready" });
});

test("a draft whose Project left this computer falls back to the host's defaults", () => {
  // Arrange
  const offer: StartOffer = {
    flows: FLOWS.filter((flow) => flow.projectId !== null),
    projects: [{ id: "project-2", name: "other" }],
    selectedProjectId: "unavailable",
  };

  // Act
  const opening = openingChoice(offer, draft({ flowId: "project-ready" }));

  // Assert
  assert.deepEqual(opening, { projectId: "project-2", flowId: "other-project" });
});

test("with nothing to offer the sheet opens with no choice at all", () => {
  // Act
  const opening = openingChoice({ projects: [], selectedProjectId: null, flows: [] });

  // Assert
  assert.deepEqual(opening, { projectId: "", flowId: "" });
});

test("switching Projects clears a Flow owned by the previous Project", () => {
  // Arrange
  const prior = openingChoice(OFFER, draft({ flowId: "project-ready" }));

  // Act
  const switched = projectChoice(OFFER, prior, "project-2");

  // Assert
  assert.deepEqual(switched, { projectId: "project-2", flowId: "" });
  assert.deepEqual(projectChoice(OFFER, switched, "project-1"), {
    projectId: "project-1",
    flowId: "",
  });
});

test("switching Projects retains a global Flow and ignores unavailable Projects", () => {
  // Arrange
  const prior = openingChoice(OFFER, draft());

  // Act
  const switched = projectChoice(OFFER, prior, "project-2");
  const rejected = projectChoice(OFFER, prior, "unavailable");

  // Assert
  assert.deepEqual(switched, {
    projectId: "project-2",
    flowId: "global-ready",
  });
  assert.deepEqual(rejected, prior);
});
