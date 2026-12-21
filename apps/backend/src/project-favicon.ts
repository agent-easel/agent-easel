import { createHash } from "node:crypto";
import { open, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { isAbsolute, join, normalize, sep } from "node:path";
import {
  operationPath,
  projectOperations,
  type ProjectFavicon,
  type Result,
  type T3Connection,
} from "@agent-easel/contracts";
import { isLocalEndpoint } from "./endpoint-local.ts";
import { failure as operationFailure } from "./result.ts";

const FAVICON_BYTE_LIMIT = 2 * 1024 * 1024;
const notFound = (): Result<never> =>
  operationFailure("not_found", "Project favicon is unavailable.", []);

export function projectFaviconUrl(id: string, faviconPath: string | null): string | null {
  if (!faviconPath) return null;
  const version = createHash("sha256").update(faviconPath).digest("hex").slice(0, 16);
  return `${operationPath(projectOperations.getProjectFavicon, id)}?v=${version}`;
}

const imageSignatures = [
  { prefix: "89504e470d0a1a0a", contentType: "image/png" },
  { prefix: "ffd8ff", contentType: "image/jpeg" },
  { prefix: "474946383761", contentType: "image/gif" },
  { prefix: "474946383961", contentType: "image/gif" },
  { prefix: "00000100", contentType: "image/x-icon" },
];

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
const unsafeSvgEntityPattern = /<!entity\b/i;
const unsafeSvgElementPattern = /<\s*(?:script|foreignobject|iframe|object|embed|applet)\b/i;
const svgTagPattern = /<[a-zA-Z][\w:-]*((?:[\s/]+(?:[^>"']|"[^"]*"|'[^']*')*)?)\s*\/?>/g;
const svgAttributePattern =
  /(?:^|[\s/])([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const eventHandlerAttributePattern = /^on[a-z]+$/i;
const unsafeUriPattern = /(?:javascript|vbscript)\s*:/i;

const xmlSpecialDelimiters = [
  { open: "<![CDATA[", close: "]]>" },
  { open: "<!--", close: "-->" },
  { open: "<?", close: "?>" },
] as const;

const consumeXmlSpecial = (source: string, index: number): number | null => {
  for (const { open, close } of xmlSpecialDelimiters) {
    if (!source.startsWith(open, index)) continue;
    const end = source.indexOf(close, index + open.length);
    return end === -1 ? -1 : end + close.length;
  }
  return null;
};

const stripXmlNonElements = (source: string): string | null => {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const lt = source.indexOf("<", index);
    if (lt === -1) return out + source.slice(index);
    out += source.slice(index, lt);
    const next = consumeXmlSpecial(source, lt);
    if (next === -1) return null;
    if (next !== null) {
      index = next;
    } else {
      out += "<";
      index = lt + 1;
    }
  }
  return out;
};

const hasUnsafeTagAttributes = (attrs: string): boolean => {
  for (const match of attrs.matchAll(svgAttributePattern)) {
    const name = match[1] ?? "";
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (eventHandlerAttributePattern.test(name) || unsafeUriPattern.test(value)) return true;
  }
  return false;
};

const hasUnsafeSvgContent = (source: string): boolean => {
  if (unsafeSvgElementPattern.test(source)) return true;
  for (const match of source.matchAll(svgTagPattern)) {
    if (match[1] && hasUnsafeTagAttributes(match[1])) return true;
  }
  return false;
};

const stripSvgProlog = (source: string): string => {
  let rest = source.replace(/^\uFEFF/, "").trimStart();
  if (/^<!doctype\s+svg\b/i.test(rest)) {
    const end = rest.indexOf(">");
    if (end === -1 || rest.slice(0, end).includes("[")) return "";
    rest = rest.slice(end + 1).trimStart();
  }
  return rest;
};

const isSafeSvg = (bytes: Uint8Array): boolean => {
  if (bytes.includes(0)) return false;
  let text: string;
  try {
    text = utf8Decoder.decode(bytes);
  } catch {
    return false;
  }
  const stripped = stripXmlNonElements(text);
  if (stripped === null || unsafeSvgEntityPattern.test(stripped) || hasUnsafeSvgContent(stripped))
    return false;
  const root = stripSvgProlog(stripped);
  return /^<svg(?=[\s/>])/i.test(root) && (/<\/svg\s*>/i.test(root) || /\/>/.test(root));
};

const imageContentType = (bytes: Uint8Array): string | null => {
  if (bytes.length >= 12) {
    const header = Buffer.from(bytes.subarray(0, 12));
    if (header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP")
      return "image/webp";
    const hex = header.toString("hex");
    const raster = imageSignatures.find(({ prefix }) => hex.startsWith(prefix))?.contentType;
    if (raster) return raster;
  }
  return isSafeSvg(bytes) ? "image/svg+xml" : null;
};

const confinedProjectFile = async (
  workspaceRoot: string,
  relativePath: string,
): Promise<string | null> => {
  if (relativePath.includes("\0")) return null;
  const normalized = normalize(relativePath);
  if (isAbsolute(normalized) || normalized.startsWith("..") || normalized.split(sep).includes(".."))
    return null;
  const root = await realpath(workspaceRoot).catch(() => null);
  if (!root) return null;
  const candidate = join(root, normalized);
  const resolved = await realpath(candidate).catch(() => null);
  if (!resolved || (!resolved.startsWith(root + sep) && resolved !== root)) return null;
  const info = await stat(resolved).catch(() => null);
  if (!info?.isFile()) return null;
  return resolved;
};

const readBoundedImage = async (path: string): Promise<Uint8Array | null> => {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  if (!handle) return null;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size <= 0 || info.size > FAVICON_BYTE_LIMIT) return null;
    const buffer = Buffer.alloc(info.size);
    const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
    if (bytesRead !== info.size) return null;
    return new Uint8Array(buffer);
  } catch {
    return null;
  } finally {
    await handle.close();
  }
};

export async function loadProjectFavicon(
  connection: Result<T3Connection>,
  project: {
    endpoint: string;
    environmentId: string;
    workspaceRoot: string;
    availability: string;
    faviconPath: string | null;
  },
): Promise<Result<ProjectFavicon>> {
  if (
    !connection.ok ||
    connection.value.state !== "ready" ||
    !connection.value.authorizationContext ||
    project.availability !== "available" ||
    !project.faviconPath ||
    !isLocalEndpoint(project.endpoint)
  )
    return notFound();
  const context = connection.value.authorizationContext;
  if (context.endpoint !== project.endpoint || context.environmentId !== project.environmentId)
    return notFound();
  const file = await confinedProjectFile(project.workspaceRoot, project.faviconPath);
  if (!file) return notFound();
  const data = await readBoundedImage(file);
  if (!data) return notFound();
  const contentType = imageContentType(data);
  if (!contentType) return notFound();
  return { ok: true, value: { contentType, data } };
}
