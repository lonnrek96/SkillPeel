import fs from "node:fs";
import path from "node:path";
import type { ExtractedReference, SkillRecord } from "../model/types.js";
import { isWithinRoot, splitLinesPreserveInfo } from "../utils/paths.js";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_HEADING_BYTES = 2 * 1024 * 1024;

function isRegularPathPart(part: string): boolean {
  return Boolean(part) && part !== "." && part !== ".." && !/[\\/:\0]/.test(part) &&
    part !== ".git" && part !== "node_modules";
}

// Match spelling even on case-insensitive volumes. Dirents exclude symlinks,
// devices and pipes at every level. Never follow a manifest-supplied path.
function regularFile(root: string, parts: string[]): string | undefined {
  let dir = root;
  for (const [i, part] of parts.entries()) {
    if (!isRegularPathPart(part)) return;
    const entry = fs.readdirSync(dir, { withFileTypes: true }).find(e => e.name === part);
    if (!entry || (i === parts.length - 1 ? !entry.isFile() : !entry.isDirectory())) return;
    dir = path.join(dir, part);
  }
  fs.accessSync(dir, fs.constants.R_OK);
  return dir;
}

/** Only a direct skills/<slug>/SKILL.md inside a validated package qualifies. */
export function detectPlugin(
  skillDir: string, scanRoot: string, explicitRoot?: string
): SkillRecord["plugin"] {
  const container = path.dirname(skillDir);
  const root = path.dirname(container);
  const slug = path.basename(skillDir);
  if (path.basename(container) !== "skills" || !SLUG.test(slug) || slug.length > 64) return;
  try {
    if (explicitRoot === undefined) {
      if (!isWithinRoot(scanRoot, root)) return;
    } else if (!explicitRoot.trim() || fs.realpathSync(explicitRoot) !== root) {
      return;
    }
    const manifest = fs.readdirSync(root).includes("plugin.json")
      ? "plugin.json" : ".codex-plugin/plugin.json";
    const file = regularFile(root, manifest.split("/"));
    if (!file || fs.statSync(file).size > MAX_MANIFEST_BYTES) return;
    const data: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    const { name, version, skills } = data as Record<string, unknown>;
    if (typeof name !== "string" || name.length > 64 || !SLUG.test(name)) return;
    if (version !== undefined && (typeof version !== "string" || !version.trim())) return;
    if (manifest === "plugin.json" && version === undefined) return;
    if (skills !== "./skills/" && skills !== "./skills" &&
        !(manifest === "plugin.json" && skills === undefined)) return;
    if (!regularFile(root, ["skills", slug, "SKILL.md"])) return;
    return { name, manifest, root };
  } catch {
    // Missing, unreadable or malformed evidence never relaxes the checks.
    return;
  }
}

// Only verify simple Markdown ATX headings. Leave ambiguous fragments blocking.
function hasHeading(file: string, fragment: string): boolean {
  if (!file.endsWith(".md") || fs.statSync(file).size > MAX_HEADING_BYTES) return false;
  const { lines } = splitLinesPreserveInfo(fs.readFileSync(file, "utf8"));
  let inHeader = lines[0]?.trim() === "---";
  let fence = "";
  for (const [index, line] of lines.entries()) {
    if (inHeader) {
      if (index && /^(---|\.\.\.)\s*$/.test(line)) inHeader = false;
      continue;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    // Do not infer rendered anchors through raw HTML or multiline comments.
    if (line.includes("<!--") || /^ {0,3}<[a-zA-Z/!?]/.test(line)) return false;
    const heading = /^ {0,3}#{1,6}[ \t]+(.+)$/.exec(line)?.[1];
    if (!heading) continue;
    const text = heading.replace(/[ \t]+#+\s*$/, "").trim().toLowerCase();
    if (/^[\p{L}\p{N} _.!?:,()-]+$/u.test(text) &&
        text.replace(/[.!?:,()]/g, "").replace(/ /g, "-") === fragment) return true;
  }
  return false;
}

/**
 * Verify one direct sibling dependency without recursively importing another
 * skill's resources, cost, or instructions. Require a simple ascent from the
 * source document to skills/, then a descent containing no further traversal.
 */
export function verifiedSibling(skill: SkillRecord, ref: ExtractedReference): string | undefined {
  if (!skill.plugin || ref.isAbsolutePath || ref.isDynamic || ref.isExternal) return;
  const source = path.posix.relative(skill.rootRelativePath, ref.sourceFile).split("/");
  const ascent = "../".repeat(source.length);
  if (!ref.cleanedTarget.startsWith(ascent)) return;
  const relative = ref.cleanedTarget.slice(ascent.length);
  const parts = relative.split("/");
  const sibling = parts[0];
  if (!sibling || sibling === skill.dirName || !SLUG.test(sibling) || sibling.length > 64 ||
      parts.length < 2 || relative.includes("%")) return;
  const { root } = skill.plugin;
  try {
    if (!regularFile(root, ["skills", skill.dirName, ...source]) ||
        !regularFile(root, ["skills", sibling, "SKILL.md"])) return;
    const target = regularFile(root, ["skills", ...parts]);
    if (!target) return;
    if (!matchesFragment(target, ref.rawTarget)) return;
    return "skills/" + relative;
  } catch {
    return;
  }
}

function matchesFragment(file: string, rawTarget: string): boolean {
  const raw = rawTarget.replace(/^<|>$/g, "");
  const hash = raw.indexOf("#");
  return hash < 0 || hasHeading(file, raw.slice(hash + 1));
}

export function isPluginDocumentPath(relative: string): boolean {
  if (relative === "README.md") return true;
  const parts = relative.split("/");
  const file = parts.pop();
  return parts[0] === "docs" && parts.every(isPluginDocumentPart) &&
    file !== undefined && isPluginDocumentPart(file) && file.endsWith(".md");
}

export function isPluginDocumentPart(name: string): boolean {
  return isRegularPathPart(name) && !name.startsWith(".") && !name.includes("%");
}

/** Verify a direct dependency on a package document from a real skill file. */
export function verifiedPluginDocument(skill: SkillRecord, ref: ExtractedReference): string | undefined {
  if (!skill.plugin || ref.isAbsolutePath || ref.isDynamic || ref.isExternal) return;
  const source = path.posix.relative(skill.rootRelativePath, ref.sourceFile).split("/");
  const ascent = "../".repeat(source.length + 1);
  if (!ref.cleanedTarget.startsWith(ascent)) return;
  const relative = ref.cleanedTarget.slice(ascent.length);
  if (!isPluginDocumentPath(relative)) return;

  const { root } = skill.plugin;
  try {
    if (!regularFile(root, ["skills", skill.dirName, ...source])) return;
    const target = regularFile(root, relative.split("/"));
    if (!target || fs.statSync(target).size === 0 || !matchesFragment(target, ref.rawTarget)) return;
    return relative;
  } catch {
    return;
  }
}
