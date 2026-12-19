import { useCallback, useEffect, useState } from "react";
import type { FlowBlock, FlowDraft, FlowGraph } from "@agent-easel/contracts";
import type { FlowBlockFocus } from "./settings-navigation.ts";
import type { FlowCanvasSelection as CanvasBlockSelection } from "./flow-graph.ts";

type Placement = {
  flow: FlowDraft;
  names: readonly string[];
  flowIds: readonly string[];
};

function placement(
  root: FlowDraft,
  graph: FlowGraph,
  flows: readonly FlowDraft[],
  path: readonly string[],
): Placement | null {
  let flow = { ...root, graph };
  const names: string[] = [];
  const flowIds: string[] = [];
  for (const id of path) {
    const block = flow.graph.blocks.find((block) => block.id === id);
    if (block?.kind !== "subflow") return null;
    const child = flows.find((candidate) => candidate.id === block.flowId);
    if (!child || (child.projectId !== null && child.projectId !== root.projectId)) return null;
    names.push(block.name || child.name);
    flow = child;
    flowIds.push(flow.id);
  }
  return { flow, names, flowIds };
}

export type NestedFlowBlock = Placement & {
  block: FlowBlock;
  path: readonly string[];
  request: number;
};

type FocusSource = {
  saved: FlowDraft | null;
  graph: FlowGraph;
  flows: readonly FlowDraft[];
  flowsReady: boolean;
  dirty: boolean;
};

type FocusState = {
  applied: FlowBlockFocus | undefined;
  nested: FlowBlockFocus | undefined;
  missingName: string | undefined;
  request: number;
};

const emptyFocus: FocusState = {
  applied: undefined,
  nested: undefined,
  missingName: undefined,
  request: 0,
};

function inspected(source: FocusSource, focus: FlowBlockFocus | undefined): NestedFlowBlock | null {
  if (!source.saved || !focus) return null;
  const at = placement(source.saved, source.graph, source.flows, focus.placementPath);
  if (
    !at ||
    at.flow.id !== focus.blockFlowId ||
    at.flowIds.length !== focus.placementFlowIds.length ||
    at.flowIds.some((id, index) => id !== focus.placementFlowIds[index])
  )
    return null;
  const block = at.flow.graph.blocks.find((block) => block.id === focus.blockId);
  return block ? { ...at, block, path: focus.placementPath, request: focus.request } : null;
}

function navigationFocus(
  source: FocusSource,
  focus: FlowBlockFocus | undefined,
  state: FocusState,
): (FocusState & { root: CanvasBlockSelection | null }) | null {
  if (state.applied === focus) return null;
  if (!focus) return { ...emptyFocus, request: state.request + 1, root: null };
  if (!source.saved || !source.flowsReady) return null;
  if (!source.dirty && source.saved.revision < focus.revision) return null;
  const found = inspected(source, focus);
  const request = state.request + 1;
  return {
    applied: focus,
    nested: found && focus.placementPath.length > 0 ? { ...focus, request } : undefined,
    missingName: found ? undefined : focus.blockName,
    request,
    root: found && focus.placementPath.length === 0 ? focus.blockId : null,
  };
}

function clickedFocus(
  source: FocusSource,
  path: readonly string[],
  blockId: string,
  request: number,
): FlowBlockFocus | null {
  if (!source.saved) return null;
  const at = placement(source.saved, source.graph, source.flows, path);
  if (!at?.flow.graph.blocks.some((block) => block.id === blockId)) return null;
  return {
    blockId,
    blockFlowId: at.flow.id,
    blockName: blockId,
    placementPath: path,
    placementFlowIds: at.flowIds,
    request,
    revision: source.saved.revision,
  };
}

export function useFlowBlockFocus({
  focus,
  source,
  select,
  registerEscape,
}: {
  focus: FlowBlockFocus | undefined;
  source: FocusSource;
  select: (id: CanvasBlockSelection | null) => void;
  registerEscape: (handler: () => void) => () => void;
}) {
  const [state, setState] = useState(emptyFocus);
  const clearNested = useCallback(
    () => setState((current) => ({ ...current, nested: undefined })),
    [],
  );
  const dismiss = useCallback(
    () => setState((current) => ({ ...current, missingName: undefined })),
    [],
  );
  const next = navigationFocus(source, focus, state);
  if (next) {
    setState(next);
    select(next.root);
  }
  const nested = inspected(source, state.nested);
  const nestedSelected = nested !== null;
  useEffect(() => {
    if (!nestedSelected) return;
    return registerEscape(clearNested);
  }, [nestedSelected, clearNested, registerEscape]);
  return {
    nested,
    missingName: state.missingName,
    request: state.request,
    dismiss,
    clearNested,
    selectNested(path: readonly string[], blockId: string) {
      const request = state.request + 1;
      const nested = clickedFocus(source, path, blockId, request);
      if (!nested) return;
      select(null);
      setState((current) => ({ ...current, missingName: undefined, nested, request }));
    },
  };
}
