import { SUBFLOW_EXPANDED_BLOCKS_LIMIT } from "./flow.ts";

interface LinkIdentity {
  readonly id: string;
  readonly serverId: string;
  readonly projectId: string | null;
}

export type DefinitionLinkTarget = LinkIdentity &
  (
    | { readonly kind: "flow" | "agent" | "run" }
    | {
        readonly kind: "run-block";
        readonly blockId: string;
        readonly invocationId: string | null;
      }
  );

export interface DefinitionLink {
  readonly url: string;
  readonly label: string;
  readonly target: DefinitionLinkTarget;
}

export interface FlowBlockLinkTarget {
  readonly kind: "flow-block";
  readonly id: string;
  readonly serverId: string;
  readonly projectId: string | null;
  readonly blockId: string;
  readonly blockFlowId: string;
  readonly placementPath: readonly string[];
  readonly placementFlowIds: readonly string[];
  readonly blockName: string;
}

const readableName = (value: string, fallback: string) =>
  value.replace(/[\p{Cc}\s]+/gu, " ").trim() || fallback;

export function flowBlockLink(
  target: FlowBlockLinkTarget,
  flowName: string,
  placementNames: readonly string[],
  projectTitle?: string,
) {
  const namedTarget = {
    ...target,
    blockName: readableName(target.blockName, readableName(target.blockId, "Block")),
  };
  const owner =
    target.projectId === null
      ? "Global"
      : `Project ${readableName(projectTitle ?? target.projectId, "Project")}`;
  const query = new URLSearchParams({
    serverId: target.serverId,
    projectId: target.projectId ?? "",
    blockId: target.blockId,
    blockFlowId: target.blockFlowId,
    placementPath: JSON.stringify(target.placementPath),
    placementFlowIds: JSON.stringify(target.placementFlowIds),
    blockName: namedTarget.blockName,
  });
  return {
    target: namedTarget,
    label: `${namedTarget.blockName} · Block · ${[readableName(flowName, "Flow"), ...placementNames.map((name) => readableName(name, "Subflow"))].join(" / ")} · Flow · ${owner}`,
    url: `${desktopLinkUrl}#v1/flow-block/${encodeURIComponent(target.id)}?${query.toString()}`,
  };
}

export const desktopLinkUrl = "https://agenteasel.app/open";
export const desktopLinkMaxLength = 4 * 1024 * 1024;

export function definitionLink(
  target: DefinitionLinkTarget,
  name: string,
  projectTitle?: string,
): DefinitionLink {
  const query = new URLSearchParams({
    serverId: target.serverId,
    projectId: target.projectId ?? "",
  });
  if (target.kind === "run-block") {
    query.set("blockId", target.blockId);
    query.set("invocationId", target.invocationId ?? "");
  }
  const scope =
    target.projectId === null ? "Global" : `Project ${projectTitle ?? target.projectId}`;
  const kind =
    target.kind === "flow"
      ? "Flow"
      : target.kind === "run"
        ? "Run"
        : target.kind === "run-block"
          ? "Run Block"
          : "Agent";
  return {
    target,
    label: `${name} · ${kind} · ${scope}`,
    url: `${desktopLinkUrl}#v1/${target.kind}/${encodeURIComponent(target.id)}?${query.toString()}`,
  };
}

const validIdentity = (value: string | null): value is string =>
  value !== null && value.length > 0 && value.length <= 2048 && !/\p{C}/u.test(value);

const validBlockIdentity = (value: string | null): value is string =>
  value !== null && value.trim().length > 0 && value.length <= 2048;

const validBlockName = (value: string | null): value is string =>
  value !== null && value.length > 0 && value.length <= 2048 && !/\p{Cc}/u.test(value);

function navigationUrl(value: string): URL | null {
  if (
    !value.startsWith(`${desktopLinkUrl}#`) ||
    value.length > desktopLinkMaxLength ||
    value !== value.trim() ||
    /\p{C}|%(?![\da-f]{2})/iu.test(value)
  )
    return null;
  const url = new URL(value);
  if (url.href.length > desktopLinkMaxLength) return null;
  if (url.origin + url.pathname !== desktopLinkUrl || url.search || url.username || url.password)
    return null;
  return url;
}

function runBlockTarget(
  identity: LinkIdentity,
  query: URLSearchParams,
): DefinitionLinkTarget | null {
  const blockId = query.get("blockId");
  const invocationId = query.get("invocationId");
  if (!validBlockIdentity(blockId)) return null;
  if (invocationId !== "" && !validIdentity(invocationId)) return null;
  if (invocationId === "new") return null;
  return {
    ...identity,
    kind: "run-block",
    blockId,
    invocationId: invocationId === "" ? null : invocationId,
  };
}

function targetQuery(kind: string, query: URLSearchParams): Omit<LinkIdentity, "id"> | null {
  const keys = [...query.keys()];
  const required =
    kind === "run-block"
      ? ["serverId", "projectId", "blockId", "invocationId"]
      : ["serverId", "projectId"];
  if (keys.length !== required.length || required.some((key) => !keys.includes(key))) return null;
  const serverId = query.get("serverId");
  const projectId = query.get("projectId");
  if (!validIdentity(serverId) || (projectId !== "" && !validIdentity(projectId))) return null;
  if ((kind === "run" || kind === "run-block") && projectId === "") return null;
  return { serverId, projectId: projectId === "" ? null : projectId };
}

function definitionTarget(url: URL): DefinitionLinkTarget | null {
  const parts = url.pathname.split("/");
  const [, version, kind, encodedId] = parts;
  if (
    parts.length !== 4 ||
    version !== "v1" ||
    (kind !== "flow" && kind !== "agent" && kind !== "run" && kind !== "run-block")
  )
    return null;
  const id = decodeURIComponent(encodedId!);
  if (!validIdentity(id) || id === "new") return null;
  const context = targetQuery(kind, url.searchParams);
  if (!context) return null;
  const identity = { ...context, id };
  return kind === "run-block" ? runBlockTarget(identity, url.searchParams) : { ...identity, kind };
}

function flowPlacements(query: URLSearchParams) {
  const placementPath: unknown = JSON.parse(query.get("placementPath")!);
  const placementFlowIds: unknown = JSON.parse(query.get("placementFlowIds")!);
  if (
    !Array.isArray(placementPath) ||
    placementPath.length > SUBFLOW_EXPANDED_BLOCKS_LIMIT ||
    !placementPath.every((part) => typeof part === "string" && validBlockIdentity(part)) ||
    !Array.isArray(placementFlowIds) ||
    placementFlowIds.length !== placementPath.length ||
    !placementFlowIds.every((part) => typeof part === "string" && validIdentity(part))
  )
    return null;
  return { placementPath, placementFlowIds };
}

function flowBlockTarget(url: URL): FlowBlockLinkTarget | null {
  const parts = url.pathname.split("/");
  if (parts.length !== 4 || parts[1] !== "v1" || parts[2] !== "flow-block") return null;
  const id = decodeURIComponent(parts[3]!);
  const keys = [...url.searchParams.keys()];
  const required = [
    "serverId",
    "projectId",
    "blockId",
    "blockFlowId",
    "placementPath",
    "placementFlowIds",
    "blockName",
  ];
  if (keys.length !== required.length || !required.every((key) => keys.includes(key))) return null;
  const serverId = url.searchParams.get("serverId");
  const projectId = url.searchParams.get("projectId");
  const blockId = url.searchParams.get("blockId");
  const blockFlowId = url.searchParams.get("blockFlowId");
  const blockName = url.searchParams.get("blockName");
  const placements = flowPlacements(url.searchParams);
  if (
    !validIdentity(id) ||
    id === "new" ||
    !validIdentity(serverId) ||
    (projectId !== "" && !validIdentity(projectId)) ||
    !validBlockIdentity(blockId) ||
    !validIdentity(blockFlowId) ||
    !validBlockName(blockName) ||
    !placements ||
    (placements.placementFlowIds.at(-1) ?? id) !== blockFlowId
  )
    return null;
  return {
    kind: "flow-block",
    id,
    serverId,
    projectId: projectId === "" ? null : projectId,
    blockId,
    blockFlowId,
    blockName,
    ...placements,
  };
}

export function parseDefinitionLink(
  value: string,
): DefinitionLinkTarget | FlowBlockLinkTarget | null {
  try {
    const url = navigationUrl(value);
    if (!url || !url.hash.startsWith("#v1/") || url.hash.slice(1).includes("#")) return null;
    const fragment = new URL(`/${url.hash.slice(1)}`, "https://navigation.invalid");
    if (fragment.pathname !== `/${url.hash.slice(1).split("?")[0]}`) return null;
    decodeURIComponent(fragment.search.slice(1).replaceAll("+", " "));
    return definitionTarget(fragment) ?? flowBlockTarget(fragment);
  } catch {
    return null;
  }
}
