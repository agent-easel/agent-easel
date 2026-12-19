import { desktopLinkUrl } from "@agent-easel/contracts";
import type { DesktopRoute } from "@agent-easel/contracts/desktop-bridge";

export function definitionActivityRoute(
  type: string,
  details: unknown,
): Extract<DesktopRoute, { kind: "link" }> | null {
  if (type !== "NSUserActivityTypeBrowsingWeb" || typeof details !== "object" || details === null)
    return null;
  const value = (details as Record<string, unknown>).webpageURL;
  if (typeof value !== "string") return null;
  if (value.length > 8192)
    return value.startsWith(`${desktopLinkUrl}#`) ? { kind: "link", url: "" } : null;
  try {
    const url = new URL(value);
    if (url.origin + url.pathname !== desktopLinkUrl) return null;
    return { kind: "link", url: value };
  } catch {
    return null;
  }
}
