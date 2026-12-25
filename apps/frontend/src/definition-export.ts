import { useState, useSyncExternalStore } from "react";
import type { DefinitionExport } from "@agent-easel/contracts";
import { portableDocumentText } from "@agent-easel/domain-validation";
import { errorDetail } from "./api.ts";
import { createListeners } from "./lib/listeners.ts";

/** Saves a file through the browser's download; the desktop app shows its own save dialog. */
function downloadFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The click starts the download synchronously; releasing the URL afterwards keeps the file.
  setTimeout(() => URL.revokeObjectURL(url));
}

/** A file name from the Flow's or Agent's name, e.g. `code-reviewer.agent.json`. */
function exportFileName({ document }: DefinitionExport): string {
  const name =
    document.kind === "flow"
      ? document.flows.find(({ key }) => key === document.rootFlowKey)!.name
      : document.agents[0].name;
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${slug || document.kind}.${document.kind}.json`;
}

export interface DefinitionExportSnapshot {
  /** The editor has unsaved changes, so Export asks before exporting the saved revision. */
  readonly confirming: boolean;
  readonly exporting: boolean;
  /** After an export: Agents whose model hint lacks a driver kind. */
  readonly driverKindOmitted: readonly string[];
  readonly error: string;
}

const idle: DefinitionExportSnapshot = {
  confirming: false,
  exporting: false,
  driverKindOmitted: [],
  error: "",
};

/**
 * Export of one editor's saved definition. Export always reads the saved revision on the server,
 * so a dirty editor confirms first; nothing here reads or changes the editor's draft.
 */
export function createDefinitionExport(
  read: () => Promise<DefinitionExport>,
  save: (name: string, text: string) => void = downloadFile,
) {
  let snapshot = idle;
  const { notify, subscribe } = createListeners();
  function set(next: DefinitionExportSnapshot) {
    snapshot = next;
    notify();
  }
  async function run() {
    set({ ...idle, exporting: true });
    try {
      const exported = await read();
      save(exportFileName(exported), portableDocumentText(exported.document));
      set({ ...idle, driverKindOmitted: exported.driverKindOmitted.map((agent) => agent.name) });
    } catch (cause) {
      set({ ...idle, error: errorDetail(cause, "AgentEasel could not export this definition.") });
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe,
    /** Export pressed: a clean editor exports at once, a dirty one asks first. */
    async request(dirty: boolean) {
      if (snapshot.exporting) return;
      if (dirty) set({ ...idle, confirming: true });
      else await run();
    },
    /** **Export saved revision**. */
    async confirm() {
      if (snapshot.confirming) await run();
    },
    /** **Keep editing**. */
    keepEditing() {
      if (snapshot.confirming) set(idle);
    },
  };
}

export type DefinitionExportModel = ReturnType<typeof createDefinitionExport>;

/** One export model per opened editor. */
export function useDefinitionExport(read: () => Promise<DefinitionExport>) {
  const [model] = useState(() => createDefinitionExport(read));
  return { model, state: useSyncExternalStore(model.subscribe, model.getSnapshot) };
}
