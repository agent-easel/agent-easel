import type { FlowBlock, FlowGraph } from "@agent-easel/contracts";

type OrderGraph<B extends Pick<FlowBlock, "id">> = Pick<FlowGraph, "connections" | "flowInput"> & {
  readonly blocks: readonly B[];
};

export function reachableBlocks<B extends Pick<FlowBlock, "id">>(graph: OrderGraph<B>): B[] {
  const byId = new Map(graph.blocks.map((block) => [block.id, block]));
  const successors = new Map<string, string[]>();
  for (const { sourceBlockId, targetBlockId, targetEndingId } of graph.connections) {
    if (targetEndingId !== undefined) continue;
    const targets = successors.get(sourceBlockId);
    if (targets) targets.push(targetBlockId);
    else successors.set(sourceBlockId, [targetBlockId]);
  }
  const queue = [...graph.flowInput.targetBlockIds];
  const reached = new Set<string>();
  const ordered: B[] = [];
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index]!;
    const block = byId.get(id);
    if (!block || reached.has(id)) continue;
    reached.add(id);
    ordered.push(block);
    queue.push(...(successors.get(id) ?? []));
  }
  return ordered;
}
