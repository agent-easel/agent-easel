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
  readonly projects: readonly StartChoice[];
  readonly selectedProjectId: string | null;
}

export function openingChoice(
  offer: StartOffer,
  flows: readonly StartChoice[],
  draft?: StartDraft,
): { readonly projectId: string; readonly flowId: string } {
  const offered =
    draft !== undefined && offer.projects.some((project) => project.id === draft.projectId);
  if (draft !== undefined && offered) {
    const flow = flows.some((candidate) => candidate.id === draft.flowId) ? draft.flowId : "";
    return { projectId: draft.projectId, flowId: flow || (flows[0]?.id ?? "") };
  }
  const projectId = offer.selectedProjectId ?? offer.projects[0]?.id ?? "";
  return { projectId, flowId: flows[0]?.id ?? "" };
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
