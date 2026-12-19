export const missingBoundaryFlowId = "00000000-0000-4000-8000-000000000000";

export function boundaryPlacementPath() {
  return [...Array.from({ length: 1662 }, () => "\u0001".repeat(200)), "\u0001".repeat(90)];
}

export function boundaryArguments(flowId = missingBoundaryFlowId, over = 0) {
  const placementPath = boundaryPlacementPath();
  placementPath[placementPath.length - 1] += "a".repeat(4 + over);
  return { flowId, placementPath };
}
