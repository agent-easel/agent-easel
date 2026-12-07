import { flowOperations, projectOperations, type FlowDraft } from "@agent-easel/contracts";
import type { ServerAccess } from "../access/server-access.ts";
import { callPaired } from "../access/paired-client.ts";
import type { StartChoice } from "./start-draft.ts";

export interface StartCatalog {
  readonly flows: readonly FlowDraft[];
  readonly projects: readonly StartChoice[];
  readonly selectedProjectId: string | null;
}

export function loadStartCatalog(access: ServerAccess): Promise<StartCatalog> {
  return Promise.all([
    callPaired(access, flowOperations.listFlows),
    callPaired(access, projectOperations.listProjects),
  ]).then(([flows, catalog]) => ({
    flows,
    projects: catalog.projects
      .filter((project) => project.availability === "available")
      .map((project) => ({ id: project.id, name: project.title })),
    selectedProjectId: catalog.selectedProjectId,
  }));
}
