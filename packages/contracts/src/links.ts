export interface DefinitionLinkTarget {
  readonly kind: "flow" | "agent";
  readonly id: string;
  readonly serverId: string;
  readonly projectId: string | null;
}

export interface DefinitionLink {
  readonly url: string;
  readonly label: string;
  readonly target: DefinitionLinkTarget;
}

export const desktopLinkScheme = "agenteasel";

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
  const kind = target.kind === "flow" ? "Flow" : "Agent";
  return {
    target,
    label: `${name} · ${kind} · ${scope}`,
    url: `${desktopLinkScheme}://open/v1/${target.kind}/${encodeURIComponent(target.id)}?${query.toString()}`,
  };
}

const validIdentity = (value: string | null): value is string =>
  value !== null && value.length > 0 && value.length <= 2048 && !/\p{C}/u.test(value);

function navigationUrl(value: string): URL | null {
  if (value.length > 8192 || value !== value.trim() || /\p{C}|%(?![\da-f]{2})|#/iu.test(value))
    return null;
  const url = new URL(value);
  if (
    url.protocol !== `${desktopLinkScheme}:` ||
    url.host !== "open" ||
    url.username ||
    url.password
  )
    return null;
  return url;
}

function definitionTarget(url: URL): DefinitionLinkTarget | null {
  const parts = url.pathname.split("/");
  const [, version, kind, encodedId] = parts;
  if (parts.length !== 4 || version !== "v1" || (kind !== "flow" && kind !== "agent")) return null;
  const id = decodeURIComponent(encodedId!);
  if (!validIdentity(id) || id === "new") return null;
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 2 || !keys.includes("serverId") || !keys.includes("projectId")) return null;
  const serverId = url.searchParams.get("serverId");
  const projectId = url.searchParams.get("projectId");
  if (!validIdentity(serverId) || (projectId !== "" && !validIdentity(projectId))) return null;
  return { kind, id, serverId, projectId: projectId === "" ? null : projectId };
}

export function parseDefinitionLink(value: string): DefinitionLinkTarget | null {
  try {
    const url = navigationUrl(value);
    return url ? definitionTarget(url) : null;
  } catch {
    return null;
  }
}
