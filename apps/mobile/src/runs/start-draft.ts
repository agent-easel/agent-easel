import type {
  FlowDraft,
  PromptSegment,
  RunDetail,
  RunImage,
  StartRunInput,
} from "@agent-easel/contracts";
import { promptText, promptTitle } from "@agent-easel/domain-validation";

export interface StartChoice {
  readonly id: string;
  readonly name: string;
}

export interface StartDraft {
  readonly projectId: string;
  readonly flowId: string;
  readonly prompt: string;
  readonly images: readonly RunImage[];
}

export interface StartRequestId {
  readonly requestId: string;
  readonly createdAt: string;
}

export interface StartOffer {
  readonly flows: readonly FlowDraft[];
  readonly projects: readonly StartChoice[];
  readonly selectedProjectId: string | null;
}

type StartSelection = Pick<StartDraft, "projectId" | "flowId">;

const offersProject = (offer: StartOffer, id: string | null | undefined): id is string =>
  offer.projects.some((project) => project.id === id);

export const offeredFlowId = (choices: readonly StartChoice[], id: string) =>
  choices.some((flow) => flow.id === id) ? id : "";

export function openingChoice(offer: StartOffer, draft?: StartDraft): StartSelection {
  const keptDraft = offersProject(offer, draft?.projectId) ? draft : undefined;
  const selectedProject = offersProject(offer, offer.selectedProjectId)
    ? offer.selectedProjectId
    : offer.projects[0]?.id;
  const projectId = keptDraft?.projectId ?? selectedProject ?? "";
  const flows = readyFlows(offer.flows, projectId);
  return {
    projectId,
    flowId: offeredFlowId(flows, keptDraft?.flowId ?? "") || (flows[0]?.id ?? ""),
  };
}

export function projectChoice(
  offer: StartOffer | null,
  selection: StartSelection,
  projectId: string,
): StartSelection {
  if (offer === null || !offersProject(offer, projectId)) return selection;
  return {
    projectId,
    flowId: offeredFlowId(readyFlows(offer.flows, projectId), selection.flowId),
  };
}

export function readyFlows(flows: readonly FlowDraft[], projectId: string): readonly StartChoice[] {
  const placeable = flows.filter(
    (flow) => flow.readiness.ready && (flow.projectId === null || flow.projectId === projectId),
  );
  return [
    ...placeable.filter((flow) => flow.projectId === null),
    ...placeable.filter((flow) => flow.projectId !== null),
  ].map((flow) => ({ id: flow.id, name: flow.name }));
}

export function startSegments(
  prompt: string,
  images: readonly RunImage[],
): readonly PromptSegment[] {
  return [
    { type: "text", text: prompt },
    ...(images.length > 0 ? [{ type: "text" as const, text: "\n\n" }] : []),
    ...images.map((image) => ({ type: "image" as const, imageId: image.imageId })),
  ];
}

export function startRequestOf(draft: StartDraft, identity: StartRequestId): StartRunInput {
  const segments = startSegments(draft.prompt, draft.images);
  return {
    requestId: identity.requestId,
    projectId: draft.projectId,
    flowId: draft.flowId,
    segments,
    images: draft.images,
    title: promptTitle(promptText(segments)) ?? "New Run",
    titleProvenance: "automatic",
    createdAt: identity.createdAt,
  };
}

export function startAgainDraft(run: RunDetail): StartDraft {
  return {
    projectId: run.task.projectId,
    flowId: run.flowId,
    prompt: promptText(run.segments).replace(/\s+$/, ""),
    images: run.images,
  };
}
