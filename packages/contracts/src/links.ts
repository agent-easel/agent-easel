export interface DefinitionLinkTarget {
  readonly kind: "flow" | "agent" | "run";
  readonly id: string;
  readonly serverId: string;
  readonly projectId: string | null;
}

export interface DefinitionLink {
  readonly url: string;
  readonly label: string;
  readonly target: DefinitionLinkTarget;
}

export const desktopLinkUrl = "https://agenteasel.app/open";

export function definitionLink(
  target: DefinitionLinkTarget,
  name: string,
  projectTitle?: string,
): DefinitionLink {
  const query = new URLSearchParams({
    serverId: target.serverId,
    projectId: target.projectId ?? "",
  });
  const scope =
    target.projectId === null ? "Global" : `Project ${projectTitle ?? target.projectId}`;
  const kind = target.kind === "flow" ? "Flow" : target.kind === "run" ? "Run" : "Agent";
  return {
    target,
    label: `${name} · ${kind} · ${scope}`,
    url: `${desktopLinkUrl}#v1/${target.kind}/${encodeURIComponent(target.id)}?${query.toString()}`,
  };
}

const validIdentity = (value: string | null): value is string =>
  value !== null && value.length > 0 && value.length <= 2048 && !/\p{C}/u.test(value);

function navigationUrl(value: string): URL | null {
  if (value.length > 8192 || value !== value.trim() || /\p{C}|%(?![\da-f]{2})/iu.test(value))
    return null;
  const url = new URL(value);
  if (url.origin + url.pathname !== desktopLinkUrl || url.search || url.username || url.password)
    return null;
  return url;
}

function definitionTarget(url: URL): DefinitionLinkTarget | null {
  const parts = url.pathname.split("/");
  const [, version, kind, encodedId] = parts;
  if (
    parts.length !== 4 ||
    version !== "v1" ||
    (kind !== "flow" && kind !== "agent" && kind !== "run")
  )
    return null;
  const id = decodeURIComponent(encodedId!);
  if (!validIdentity(id) || id === "new") return null;
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 2 || !keys.includes("serverId") || !keys.includes("projectId")) return null;
  const serverId = url.searchParams.get("serverId");
  const projectId = url.searchParams.get("projectId");
  if (!validIdentity(serverId) || (projectId !== "" && !validIdentity(projectId))) return null;
  if (kind === "run" && projectId === "") return null;
  return { kind, id, serverId, projectId: projectId === "" ? null : projectId };
}

export function parseDefinitionLink(value: string): DefinitionLinkTarget | null {
  try {
    const url = navigationUrl(value);
    if (!url || !url.hash.startsWith("#v1/") || url.hash.slice(1).includes("#")) return null;
    return definitionTarget(new URL(`/${url.hash.slice(1)}`, "https://navigation.invalid"));
  } catch {
    return null;
  }
}
