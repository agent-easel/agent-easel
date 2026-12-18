import type { FlowBlock, FlowGraph } from "@agent-easel/contracts";

type OrderGraph<B extends Pick<FlowBlock, "id">> = Pick<FlowGraph, "connections" | "flowInput"> & {
  readonly blocks: readonly B[];
};

function successorIds(graph: OrderGraph<Pick<FlowBlock, "id">>, known: ReadonlySet<string>) {
  const successors = new Map<string, string[]>();
  for (const { sourceBlockId, targetBlockId, targetEndingId } of graph.connections) {
    if (targetEndingId !== undefined || !known.has(targetBlockId)) continue;
    const targets = successors.get(sourceBlockId);
    if (targets) targets.push(targetBlockId);
    else successors.set(sourceBlockId, [targetBlockId]);
  }
  return successors;
}

function breadthFirstRanks(roots: readonly string[], successors: ReadonlyMap<string, string[]>) {
  const rank = new Map<string, number>();
  const queue = [...roots];
  for (const id of queue) {
    if (rank.has(id)) continue;
    rank.set(id, rank.size);
    queue.push(...(successors.get(id) ?? []));
  }
  return rank;
}

function nonLoopInDegrees(roots: readonly string[], successors: ReadonlyMap<string, string[]>) {
  const inDegree = new Map<string, number>();
  const entered = new Set<string>();
  const open = new Set<string>();
  for (const root of roots) {
    if (entered.has(root)) continue;
    entered.add(root);
    open.add(root);
    const stack = [{ id: root, next: 0 }];
    while (stack.length) {
      const frame = stack.at(-1)!;
      const target = successors.get(frame.id)?.[frame.next++];
      if (target === undefined) {
        open.delete(frame.id);
        stack.pop();
        continue;
      }
      if (open.has(target)) continue;
      inDegree.set(target, (inDegree.get(target) ?? 0) + 1);
      if (entered.has(target)) continue;
      entered.add(target);
      open.add(target);
      stack.push({ id: target, next: 0 });
    }
  }
  return inDegree;
}

function takeFirstRanked(ready: string[], rank: ReadonlyMap<string, number>) {
  let first = 0;
  for (let index = 1; index < ready.length; index++)
    if (rank.get(ready[index]!)! < rank.get(ready[first]!)!) first = index;
  return ready.splice(first, 1)[0]!;
}

function breadthFirstAfterFeeders(
  rank: ReadonlyMap<string, number>,
  successors: ReadonlyMap<string, string[]>,
  inDegree: Map<string, number>,
) {
  const ready = [...rank.keys()].filter((id) => !inDegree.get(id));
  const ordered: string[] = [];
  while (ready.length) {
    const id = takeFirstRanked(ready, rank);
    ordered.push(id);
    for (const target of successors.get(id) ?? []) {
      const remaining = inDegree.get(target) ?? 0;
      if (remaining === 0) continue;
      inDegree.set(target, remaining - 1);
      if (remaining === 1) ready.push(target);
    }
  }
  return ordered;
}

export function reachableBlocks<B extends Pick<FlowBlock, "id">>(graph: OrderGraph<B>): B[] {
  const byId = new Map(graph.blocks.map((block) => [block.id, block]));
  const successors = successorIds(graph, new Set(byId.keys()));
  const roots = graph.flowInput.targetBlockIds.filter((id) => byId.has(id));
  return breadthFirstAfterFeeders(
    breadthFirstRanks(roots, successors),
    successors,
    nonLoopInDegrees(roots, successors),
  ).map((id) => byId.get(id)!);
}
