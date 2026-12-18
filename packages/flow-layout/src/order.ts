import type { FlowBlock, FlowGraph } from "@agent-easel/contracts";

type OrderGraph<B extends Pick<FlowBlock, "id">> = Pick<FlowGraph, "connections" | "flowInput"> & {
  readonly blocks: readonly B[];
};

type Frontier = "breadth-first" | "depth-first";

interface Step {
  readonly id: string;
  readonly finished: boolean;
}

function successorIds(graph: OrderGraph<Pick<FlowBlock, "id">>, frontier: Frontier) {
  const successors = new Map<string, string[]>();
  for (const { sourceBlockId, targetBlockId, targetEndingId } of graph.connections) {
    if (frontier === "depth-first" && targetEndingId !== undefined) continue;
    const targets = successors.get(sourceBlockId);
    if (targets) targets.push(targetBlockId);
    else successors.set(sourceBlockId, [targetBlockId]);
  }
  return successors;
}

function nextStep(steps: Step[], frontier: Frontier, taken: { count: number }) {
  return frontier === "depth-first" ? steps.pop() : steps[taken.count++];
}

function enter(steps: Step[], frontier: Frontier, id: string, targets: readonly string[]) {
  if (frontier === "breadth-first") {
    for (const target of targets) steps.push({ id: target, finished: false });
    return;
  }
  steps.push({ id, finished: true });
  for (const target of targets.toReversed()) steps.push({ id: target, finished: false });
}

function walk<B extends Pick<FlowBlock, "id">>(
  graph: OrderGraph<B>,
  roots: readonly string[],
  frontier: Frontier,
  visited: Set<string>,
): B[] {
  const byId = new Map(graph.blocks.map((block) => [block.id, block]));
  const successors = successorIds(graph, frontier);
  const initial = roots.map((id) => ({ id, finished: false }));
  const steps = frontier === "depth-first" ? initial.toReversed() : initial;
  const taken = { count: 0 };
  const ordered: B[] = [];
  for (let step = nextStep(steps, frontier, taken); step; step = nextStep(steps, frontier, taken)) {
    const block = byId.get(step.id);
    if (!block || (!step.finished && visited.has(step.id))) continue;
    if (step.finished || frontier === "breadth-first") ordered.push(block);
    if (step.finished) continue;
    visited.add(step.id);
    enter(steps, frontier, step.id, successors.get(step.id) ?? []);
  }
  return frontier === "depth-first" ? ordered.toReversed() : ordered;
}

export function reachableBlocks<B extends Pick<FlowBlock, "id">>(graph: OrderGraph<B>): B[] {
  return walk(graph, graph.flowInput.targetBlockIds, "breadth-first", new Set());
}

export function layoutBlockOrder<B extends Pick<FlowBlock, "id">>(graph: OrderGraph<B>): B[] {
  const visited = new Set<string>();
  return [
    ...walk(graph, graph.flowInput.targetBlockIds, "depth-first", visited),
    ...walk(
      graph,
      graph.blocks.map((block) => block.id),
      "depth-first",
      visited,
    ),
  ];
}
