import { RUN_IMAGE_LIMIT } from "@agent-easel/domain-validation";

const NEW_RUN_ACTION_ID = "new-run";

export interface StartReadiness {
  readonly starting: boolean;
  readonly projectId: string;
  readonly flowId: string;
  readonly prompt: string;
  readonly images: number;
  readonly reachable: boolean;
}

export const canStartRun = ({
  starting,
  projectId,
  flowId,
  prompt,
  images,
  reachable,
}: StartReadiness) =>
  reachable &&
  !starting &&
  projectId !== "" &&
  flowId !== "" &&
  prompt.trim() !== "" &&
  images <= RUN_IMAGE_LIMIT;

export function startAvailableActions<Action extends { readonly id: string }>(
  actions: readonly Action[],
  reachable: boolean,
): readonly (Action | (Action & { readonly enabled: false }))[] {
  if (reachable) return actions;
  return actions.map((action) =>
    action.id === NEW_RUN_ACTION_ID ? { ...action, enabled: false as const } : action,
  );
}
