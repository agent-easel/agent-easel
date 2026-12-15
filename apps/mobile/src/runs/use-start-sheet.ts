import { useEffect, useMemo, useRef, useState } from "react";
import type { RunDetail, RunImage } from "@agent-easel/contracts";
import { RUN_IMAGE_LIMIT } from "@agent-easel/domain-validation";
import { pairingScope } from "../access/pairing-scope.ts";
import { useUnreachable } from "../connection/use-unreachable.ts";
import { canStartRun } from "./start-availability.ts";
import {
  pickChosenImage,
  restageImage,
  startCatalog,
  startRun,
  stageImage,
} from "./native-start.ts";
import {
  offeredFlowId,
  openingChoice,
  projectChoice,
  readyFlows,
  startRequestOf,
  type StartChoice,
  type StartDraft,
  type StartOffer,
} from "./start-draft.ts";

const IMAGE_LIMIT_NOTE = `Attach at most ${String(RUN_IMAGE_LIMIT)} images.`;

const READ_CATALOG_FAILURE = "The phone could not read Flows and Projects from the host.";
const OPEN_PICKER_FAILURE = "The phone could not open its own photo picker.";
const ATTACH_FAILURE = "That image could not be attached.";
const START_FAILURE = "This Run could not be started.";

const BLANK: StartDraft = { projectId: "", flowId: "", prompt: "", images: [] };
const NO_PROJECT: StartChoice = { id: "", name: "None" };

const messageOf = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback;

const newRequestId = () =>
  `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const offeredFlows = (catalog: StartOffer | null, projectId: string) =>
  catalog === null ? [] : readyFlows(catalog.flows, projectId);

const offeredProjects = (catalog: StartOffer | null) => catalog?.projects ?? [];

const chosenProject = (catalog: StartOffer | null, projectId: string) =>
  offeredProjects(catalog).find((candidate) => candidate.id === projectId) ?? NO_PROJECT;

function attachImage(
  attached: number,
  current: () => void,
  onStaged: (add: (current: readonly RunImage[]) => readonly RunImage[]) => void,
  onProblem: (message: string) => void,
): void {
  if (attached >= RUN_IMAGE_LIMIT) {
    onProblem(IMAGE_LIMIT_NOTE);
    return;
  }
  pickChosenImage().then(
    (picked) => {
      if (picked === undefined) return;
      Promise.resolve()
        .then(() => {
          current();
          return stageImage(picked, `image-${String(attached + 1)}`);
        })
        .then(
          (staged) => onStaged((held) => [...held, staged]),
          (cause: unknown) => onProblem(messageOf(cause, ATTACH_FAILURE)),
        );
    },
    () => onProblem(OPEN_PICKER_FAILURE),
  );
}

export interface StartSheet {
  readonly flows: readonly StartChoice[];
  readonly projects: readonly StartChoice[];
  readonly projectName: string;
  readonly projectId: string;
  readonly flowId: string;
  readonly prompt: string;
  readonly images: readonly RunImage[];
  readonly problem: string | null;
  readonly choosingProject: boolean;
  readonly canStart: boolean;
  readonly unreachable: boolean;
  chooseFlow(flowId: string): void;
  toggleProject(): void;
  chooseProject(projectId: string): void;
  changePrompt(prompt: string): void;
  attach(): void;
  start(): Promise<RunDetail | null>;
}

export function useStartSheet(draft: StartDraft | undefined, again: boolean): StartSheet {
  const held = draft ?? BLANK;
  const [catalog, setCatalog] = useState<StartOffer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [selection, setSelection] = useState({ projectId: held.projectId, flowId: held.flowId });
  const [prompt, setPrompt] = useState(held.prompt);
  const [images, setImages] = useState<readonly RunImage[]>(held.images);
  const [choosingProject, setChoosingProject] = useState(false);
  const [starting, setStarting] = useState(false);
  const requestId = useRef(newRequestId());
  const current = useRef(pairingScope.bind());
  const unreachable = useUnreachable();

  useEffect(() => {
    if (catalog !== null) return;
    let open = true;
    startCatalog().then(
      (loaded) => {
        if (!open) return;
        setCatalog(loaded);
        setProblem((now) => (now === READ_CATALOG_FAILURE ? null : now));
        setSelection(openingChoice(loaded, draft));
      },
      () => open && setProblem(READ_CATALOG_FAILURE),
    );
    return () => {
      open = false;
    };
  }, [draft, catalog, unreachable]);

  const project = chosenProject(catalog, selection.projectId);
  const projectId = project.id;
  const flows = useMemo(() => offeredFlows(catalog, projectId), [catalog, projectId]);
  const flowId = offeredFlowId(flows, selection.flowId);
  const canStart = canStartRun({
    starting,
    projectId,
    flowId,
    prompt,
    images: images.length,
    reachable: !unreachable,
  });

  const attach = () => attachImage(images.length, () => current.current(), setImages, setProblem);

  const start = async () => {
    if (!canStart) return null;
    setStarting(true);
    setProblem(null);
    const request = startRequestOf(
      { projectId, flowId, prompt, images },
      { requestId: requestId.current, createdAt: new Date().toISOString() },
    );
    try {
      if (again) await Promise.all(images.map((image) => restageImage(image)));
      current.current();
      return await startRun(request);
    } catch (cause: unknown) {
      setStarting(false);
      setProblem(messageOf(cause, START_FAILURE));
      return null;
    }
  };

  return {
    flows,
    projects: offeredProjects(catalog),
    projectName: project.name,
    projectId,
    flowId,
    prompt,
    images,
    problem,
    choosingProject,
    canStart,
    unreachable,
    chooseFlow: (id) => setSelection((selected) => ({ ...selected, flowId: id })),
    toggleProject: () => setChoosingProject(!choosingProject),
    chooseProject: (id) => {
      setSelection((selected) => projectChoice(catalog, selected, id));
      setChoosingProject(false);
    },
    changePrompt: setPrompt,
    attach,
    start,
  };
}
