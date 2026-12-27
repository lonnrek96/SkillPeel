import fs from "node:fs";
import path from "node:path";
import { isMap, isScalar, LineCounter, parseDocument } from "yaml";
import type {
  DiscoveryResult,
  FrontmatterField,
  SkillRecord,
  SkillResource,
  SkippedEntry
} from "../../core/model/types.js";
import { parseSkillDocument } from "../../core/parser/skillParser.js";
import { directoryResource } from "../../core/discovery/directoryResource.js";
import {
  compareCodepoint,
  isWithinRoot,
  sanitizeTargetLabel,
  toRelativePosix
} from "../../core/utils/paths.js";

export interface SkillHubRegistryEntry {
  category: string;
  name: string;
  version: string;
  entryFile: string;
  skill: SkillRecord;
}

export interface SkillHubDiscoveryResult {
  discovery: DiscoveryResult;
  entries: SkillHubRegistryEntry[];
}

/** The registry can store a body-only skill.md alongside its versioned manifest. */
function readRegistryMetadata(skill: SkillRecord, version: string): void {
  if (skill.parseStatus !== "missing-frontmatter") return;
  const manifest = skill.resources.find(r => r.skillRelativePath === "skill.json");
  if (!manifest) return;
  const text = fs.readFileSync(manifest.absolutePath, "utf8");
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  if (data?.entry !== "skill.md" || data.version !== version ||
      typeof data.name !== "string" || typeof data.description !== "string") return;

  // Locate top-level keys precisely, including in minified JSON. Exclude unrelated
  // manifest values from evidence and retain the original Markdown line numbers.
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, uniqueKeys: true, prettyErrors: false });
  if (doc.errors.length || !isMap(doc.contents)) return;
  const fields: Record<string, FrontmatterField> = {};
  for (const { key } of doc.contents.items) {
    if (!isScalar(key) || (key.value !== "name" && key.value !== "description")) continue;
    const { line, col } = lineCounter.linePos(key.range?.[0] ?? 0);
    fields[key.value] = {
      key: key.value,
      value: data[key.value],
      location: { file: manifest.relativePath, line, column: col }
    };
  }
  if (!fields.name || !fields.description) return;
  skill.parseStatus = "ok";
  skill.parseIssues = [];
  skill.frontmatter = {
    status: "ok", raw: null, startLine: null, endLine: null, errors: [],
    data: { name: data.name, description: data.description }, fields
  };
}

/**
 * Opt-in SkillHub registry format adapter (SP-35).
 * Reads versioned `<category>/<name>/<version>/skill.md` layouts purely from disk
 * without importing or requiring any SkillHub installation.
 */
export function discoverSkillHubRegistry(
  registrySkillsRoot: string
): SkillHubDiscoveryResult {
  const targetLabel = sanitizeTargetLabel(registrySkillsRoot);
  const skipped: SkippedEntry[] = [];
  const errors: Array<{ code: string; message: string; path: string }> = [];
  const entries: SkillHubRegistryEntry[] = [];
  const skills: SkillRecord[] = [];

  let rootReal: string;
  try {
    rootReal = fs.realpathSync(registrySkillsRoot);
  } catch (err) {
    errors.push({
      code: "missing-target",
      message: err instanceof Error ? err.message : String(err),
      path: targetLabel
    });
    return {
      discovery: {
        mode: "scan",
        targetLabel,
        rootRealPath: null,
        kind: "missing-target",
        skills: [],
        skipped,
        errors
      },
      entries
    };
  }

  const visited = new Set<string>([rootReal]);

  function collectSkillResources(skillDir: string) {
    const out: SkillResource[] = [];
    const directories: SkillResource[] = [];
    function walkRes(dir: string): void {
      let items: fs.Dirent[];
      try {
        items = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      directories.push(directoryResource(rootReal, skillDir, dir));
      for (const e of items) {
        if (e.name === ".git" || e.name === "node_modules") continue;
        const full = path.join(dir, e.name);
        if (e.isSymbolicLink()) {
          try {
            const real = fs.realpathSync(full);
            if (!isWithinRoot(rootReal, real)) {
              skipped.push({
                path: toRelativePosix(rootReal, full),
                reason: "symlink-outside-root",
                detail: "Skipped symlink outside registry root."
              });
              continue;
            }
          } catch {
            continue;
          }
        }
        if (e.isDirectory()) {
          walkRes(full);
        } else if (e.isFile()) {
          const skillRel = toRelativePosix(skillDir, full);
          if (skillRel === "skill.md" || skillRel === "SKILL.md") continue;
          const st = fs.statSync(full);
          out.push({
            relativePath: toRelativePosix(rootReal, full),
            skillRelativePath: skillRel,
            absolutePath: full,
            sizeBytes: st.size,
            readable: true,
            isMarkdown: e.name.toLowerCase().endsWith(".md")
          });
        }
      }
    }
    walkRes(skillDir);
    out.sort((a, b) => compareCodepoint(a.relativePath, b.relativePath));
    return { resources: out, directories };
  }

  function walk(dir: string): void {
    let dirEntries: fs.Dirent[];
    try {
      dirEntries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      skipped.push({
        path: toRelativePosix(rootReal, dir),
        reason: "unreadable",
        detail: err instanceof Error ? err.message : String(err)
      });
      return;
    }

    dirEntries.sort((a, b) => compareCodepoint(a.name, b.name));
    const entryFile = dirEntries.find(
      (d) => d.isFile() && (d.name === "skill.md" || d.name === "SKILL.md")
    );
    if (entryFile) {
      const relDir = toRelativePosix(rootReal, dir);
      const segments = relDir.split("/");
      const version = segments[segments.length - 1] ?? "0.0.0";
      const name = segments[segments.length - 2] ?? path.basename(dir);
      const category = segments.slice(0, Math.max(1, segments.length - 2)).join("/") || "general";
      const fullEntry = path.join(dir, entryFile.name);
      const entryRel = toRelativePosix(rootReal, fullEntry);

      try {
        const content = fs.readFileSync(fullEntry, "utf8");
        const { resources, directories } = collectSkillResources(dir);
        const parsed = parseSkillDocument({
          id: `${category}/${name}@${version}`,
          dirName: name,
          rootRelativePath: relDir,
          entryFile: entryRel,
          content,
          platform: "skillhub",
          scope: `skillhub:${category}`,
          directories,
          resources
        });
        if (entryFile.name === "skill.md") readRegistryMetadata(parsed, version);
        skills.push(parsed);
        entries.push({ category, name, version, entryFile: entryRel, skill: parsed });
      } catch (err) {
        skipped.push({
          path: entryRel,
          reason: "unreadable",
          detail: err instanceof Error ? err.message : String(err)
        });
      }
      return;
    }

    for (const d of dirEntries) {
      if (!d.isDirectory() || d.name === ".git" || d.name === "node_modules") {
        continue;
      }
      const child = path.join(dir, d.name);
      try {
        const real = fs.realpathSync(child);
        if (!isWithinRoot(rootReal, real) || visited.has(real)) continue;
        visited.add(real);
        walk(child);
      } catch {
        // skip broken
      }
    }
  }

  walk(rootReal);
  skills.sort((a, b) => compareCodepoint(a.id, b.id));
  entries.sort((a, b) => compareCodepoint(a.skill.id, b.skill.id));

  return {
    discovery: {
      mode: "scan",
      targetLabel,
      rootRealPath: rootReal,
      kind: skills.length === 0 ? "empty" : "skill-collection",
      skills,
      skipped,
      errors
    },
    entries
  };
}
