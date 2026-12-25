import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument, visit } from "yaml";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const depSections = ["dependencies", "devDependencies", "optionalDependencies"];
const markdownLinkPattern = /!?\[(?:[^\]\\]|\\.)*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function slugifyHeading(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s/g, "-");
}

function extractAnchors(markdown) {
  const anchors = new Set();
  const counts = new Map();
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (!match) continue;
    const base = slugifyHeading(match[1]);
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

function stripCodeFromMarkdown(markdown) {
  let inFence = false;
  const withoutCode = markdown
    .split("\n")
    .map((line) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return "";
      }
      return inFence ? "" : line.replace(/`[^`]*`/g, "");
    })
    .join("\n");
  return withoutCode.replace(/<!--[\s\S]*?-->/g, "");
}

function isExternalLink(target) {
  return /^(?:https?:|mailto:|tel:|data:|#?$)/i.test(target);
}

function validateLinkTarget(sourceFile, rawTarget, files, anchorCache) {
  if (rawTarget.startsWith("#")) {
    const anchor = rawTarget.slice(1).toLowerCase();
    const anchors = anchorCache.get(sourceFile);
    return anchors && anchors.has(anchor)
      ? null
      : `${sourceFile}: broken anchor link (${rawTarget})`;
  }
  if (isExternalLink(rawTarget)) return null;

  const [pathPart, fragment] = rawTarget.split("#");
  const cleanPath = pathPart.split("?")[0];
  if (!cleanPath) return null;

  const resolved = posix.normalize(posix.join(posix.dirname(sourceFile), cleanPath));
  if (resolved.startsWith("..")) {
    return `${sourceFile}: link escapes repository (${rawTarget})`;
  }
  if (!files.has(resolved)) {
    return `${sourceFile}: broken file link (${rawTarget} -> ${resolved})`;
  }
  if (fragment) {
    const anchors = anchorCache.get(resolved);
    if (anchors && !anchors.has(fragment.toLowerCase())) {
      return `${sourceFile}: broken anchor (${rawTarget})`;
    }
  }
  return null;
}

export function checkMarkdownLinks(fileMap) {
  const files = new Set(fileMap.keys());
  const anchorCache = new Map();
  for (const [path, content] of fileMap.entries()) {
    if (path.endsWith(".md") && typeof content === "string") {
      anchorCache.set(path, extractAnchors(content));
    }
  }

  const issues = [];
  for (const [path, content] of fileMap.entries()) {
    if (!path.endsWith(".md") || path === "CHANGELOG.md" || typeof content !== "string") continue;
    const stripped = stripCodeFromMarkdown(content);
    for (const match of stripped.matchAll(markdownLinkPattern)) {
      const error = validateLinkTarget(path, match[1], files, anchorCache);
      if (error) issues.push(error);
    }
  }
  return issues;
}

const exactVersionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function findInexactPins(path, section, deps, workspaceNames) {
  const issues = [];
  for (const [dep, specifier] of Object.entries(deps ?? {})) {
    const valid = workspaceNames.has(dep)
      ? specifier === "workspace:*"
      : typeof specifier === "string" && exactVersionPattern.test(specifier);
    if (!valid) {
      const expected = workspaceNames.has(dep) ? '"workspace:*"' : "an exact version";
      issues.push(
        `${path}: ${section}.${dep} must use ${expected}, found ${JSON.stringify(specifier)}`,
      );
    }
  }
  return issues;
}

export function checkPackageInvariants(packages, manifestVersion) {
  const issues = [];
  const rootPkg = packages.get("package.json");
  const desktopPkg = packages.get("apps/desktop/package.json");

  if (rootPkg && desktopPkg && rootPkg.version !== desktopPkg.version) {
    issues.push(
      `version mismatch: package.json (${rootPkg.version}) !== apps/desktop/package.json (${desktopPkg.version})`,
    );
  }
  if (rootPkg && manifestVersion && rootPkg.version !== manifestVersion) {
    issues.push(
      `version mismatch: package.json (${rootPkg.version}) !== .release-please-manifest.json (${manifestVersion})`,
    );
  }

  const workspaceNames = new Set(
    [...packages.values()].map((pkg) => pkg.name).filter((name) => typeof name === "string"),
  );
  for (const [path, pkg] of packages.entries()) {
    for (const section of depSections) {
      issues.push(...findInexactPins(path, section, pkg[section], workspaceNames));
    }
  }
  return issues;
}

export function checkToolchain(rootPkg, nodeVersionFiles) {
  const { node, pnpm } = rootPkg.engines;
  const issues = [];
  for (const [path, content] of nodeVersionFiles.entries()) {
    if (content.trim() !== node) {
      issues.push(`${path}: ${content.trim()} !== engines.node (${node}) in package.json`);
    }
  }
  if (rootPkg.packageManager !== `pnpm@${pnpm}`) {
    issues.push(
      `package.json: packageManager (${rootPkg.packageManager}) !== engines.pnpm (${pnpm})`,
    );
  }
  return issues;
}

function actionUses(content) {
  const uses = [];
  visit(parseDocument(content), {
    Pair(_, { key, value }) {
      if (key.value === "uses") uses.push({ use: String(value?.value), version: value?.comment });
    },
  });
  return uses;
}

export function checkActionPins(workflows) {
  const issues = [];
  const pinned = new Map();
  for (const [path, content] of workflows.entries()) {
    for (const { use, version } of actionUses(content)) {
      if (use.startsWith("./")) continue;
      const [action, ref = ""] = use.split("@");
      if (!/^[0-9a-f]{40}$/.test(ref) || !/^ v\d+(?:\.\d+)*$/.test(version)) {
        issues.push(`${path}: pin ${use} to a full commit SHA followed by "# vX.Y.Z"`);
        continue;
      }
      const repository = action.split("/", 2).join("/");
      const pin = `${ref} #${version}`;
      const first = pinned.get(repository) ?? pin;
      pinned.set(repository, first);
      if (pin !== first)
        issues.push(`${path}: ${repository} is pinned to ${pin} here and ${first} elsewhere`);
    }
  }
  return issues;
}

function workspaceGlobs(workspace) {
  const globs = [];
  let inPackages = false;
  for (const line of workspace.split("\n")) {
    if (/^\S/.test(line)) inPackages = line.trim() === "packages:";
    const item = inPackages && /^\s+-\s+(\S+)\s*$/.exec(line);
    if (item) globs.push(item[1]);
  }
  return globs;
}

export function isWorkspaceManifest(path, workspace) {
  if (path === "package.json") return true;
  return workspaceGlobs(workspace).some((glob) => {
    const directory = glob.split("/").map((part) => (part === "*" ? "[^/]+" : RegExp.escape(part)));
    return new RegExp(`^${directory.join("/")}/package\\.json$`).test(path);
  });
}

function trackedFiles(cwd) {
  return execFileSync("git", ["ls-files", "-z"], { cwd, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
}

function loadRepoState(cwd) {
  const tracked = trackedFiles(cwd);
  const workspace = readFileSync(resolve(cwd, "pnpm-workspace.yaml"), "utf8");
  const fileMap = new Map();
  const packages = new Map();

  for (const rel of tracked) {
    const abs = resolve(cwd, rel);
    if (!existsSync(abs)) continue;
    if (rel.endsWith(".md")) {
      fileMap.set(rel, readFileSync(abs, "utf8"));
    } else {
      fileMap.set(rel, null);
    }
    if (isWorkspaceManifest(rel, workspace)) {
      packages.set(rel, JSON.parse(readFileSync(abs, "utf8")));
    }
  }
  for (const rel of tracked) {
    let dir = dirname(rel);
    while (dir && dir !== ".") {
      fileMap.set(relative(cwd, resolve(cwd, dir)), null);
      dir = dirname(dir);
    }
  }

  const readTracked = (paths) =>
    new Map(paths.map((path) => [path, readFileSync(resolve(cwd, path), "utf8")]));
  const manifest = JSON.parse(readFileSync(resolve(cwd, ".release-please-manifest.json"), "utf8"));
  return {
    fileMap,
    packages,
    manifestVersion: manifest["."],
    nodeVersionFiles: readTracked([".node-version", ".nvmrc"]),
    workflows: readTracked(
      tracked.filter((path) => /^\.github\/.+\.ya?ml$/.test(path) && fileMap.has(path)),
    ),
  };
}

if (import.meta.main) {
  const { fileMap, packages, manifestVersion, nodeVersionFiles, workflows } =
    loadRepoState(rootDir);
  const issues = [
    ...checkPackageInvariants(packages, manifestVersion),
    ...checkToolchain(packages.get("package.json"), nodeVersionFiles),
    ...checkActionPins(workflows),
    ...checkMarkdownLinks(fileMap),
  ];
  if (issues.length > 0) {
    console.error(
      `Repository invariant check failed:\n${issues.map((line) => `  ${line}`).join("\n")}`,
    );
    process.exit(1);
  }
}
