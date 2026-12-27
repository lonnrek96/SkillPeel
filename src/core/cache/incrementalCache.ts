import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SkillPeelConfig } from "../config/config.js";
import { discoverTarget, linkFailureReason, type DiscoverOptions } from "../discovery/discover.js";
import { detectPlugin, isPluginDocumentPart, isPluginDocumentPath } from "../discovery/plugin.js";
import {
  RULE_SET_VERSION,
  RuleEngine,
  TOOL_VERSION,
  type RuleDefinition
} from "../engine/ruleEngine.js";
import type { ScanReport } from "../model/types.js";
import { getDefaultRules } from "../../rules/index.js";
import { compareCodepoint, isWithinRoot } from "../utils/paths.js";

const CACHE_SCHEMA_VERSION = "0.5.0";
const PLUGIN_CACHE_ENTRIES = new Set(["skills", "plugin.json", ".codex-plugin"]);

interface CacheFilePayload {
  cacheSchemaVersion: string;
  toolVersion: string;
  ruleSetVersion: string;
  signature: string;
  report: ScanReport;
}

interface IncrementalScanOptions extends Pick<DiscoverOptions, "mode" | "strict" | "pluginRoot"> {
  cacheFile: string;
  config?: SkillPeelConfig;
  rules?: RuleDefinition[];
}

function hashObject(obj: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(obj), "utf8")
    .digest("hex");
}

function computeWorkspaceSignature(
  targetPath: string,
  options: IncrementalScanOptions
): string | undefined {
  const { mode, strict, pluginRoot, cacheFile, config } = options;
  if (pluginRoot !== undefined && (strict || pluginRoot.trim() === "")) {
    return undefined;
  }
  // A cache must never replace package evidence or turn a missing reference
  // into a file on the next scan. Fall back to a full read-only inspection.
  if (/\.md$|^(?:install\.py|plugin\.json)$/i.test(path.basename(cacheFile))) return undefined;
  try {
    const existing = fs.lstatSync(cacheFile, { throwIfNoEntry: false });
    if (existing && (!existing.isFile() || existing.nlink > 1)) return undefined;
  } catch {
    return undefined;
  }

  const hash = crypto.createHash("sha256");
  hash.update(
    JSON.stringify({
      cacheSchemaVersion: CACHE_SCHEMA_VERSION,
      toolVersion: TOOL_VERSION,
      ruleSetVersion: RULE_SET_VERSION,
      mode,
      strict: strict === true,
      configHash: hashObject(config ?? {})
    })
  );

  let rootReal: string;
  let rootStat: fs.Stats;
  try {
    rootReal = fs.realpathSync(targetPath);
    rootStat = fs.statSync(rootReal);
  } catch {
    // Missing or inaccessible paths have no stable identity. Recheck them
    // instead of replaying another target's diagnostics from a shared cache.
    return undefined;
  }

  let pluginRootReal: string | undefined;
  if (pluginRoot !== undefined) {
    const skillRoot = rootStat.isDirectory() ? rootReal : path.dirname(rootReal);
    if (!rootStat.isDirectory() && (!rootStat.isFile() || path.basename(rootReal) !== "SKILL.md")) {
      return undefined;
    }
    // Validate before expanding the cache walk, even on a potential cache hit.
    pluginRootReal = detectPlugin(skillRoot, skillRoot, pluginRoot)?.root;
    if (!pluginRootReal) return undefined;
  }

  // The same files can have different names and package parents at another root.
  hash.update(JSON.stringify([rootReal, targetPath, pluginRootReal]));

  let cacheReal = path.resolve(cacheFile);
  try {
    cacheReal = fs.realpathSync(cacheFile);
  } catch {
    // file may not exist yet; resolve parent dir if possible
    try {
      cacheReal = path.join(
        fs.realpathSync(path.dirname(cacheFile)),
        path.basename(cacheFile)
      );
    } catch {
      // keep resolved path
    }
  }

  const visited = new Set<string>();
  const scanRoot = rootStat.isFile() ? path.dirname(rootReal) : rootReal;
  let hasUnhashedAlias = false;
  const fileEntries: Array<{ rel: string; statSig: string }> = [];

  function walk(dir: string, pluginDocs = false): void {
    let real: string;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      if (!pluginDocs) fileEntries.push({ rel: path.relative(rootReal, dir), statSig: "UNREADABLE" });
      return;
    }
    entries.sort((a, b) => compareCodepoint(a.name, b.name));

    for (const e of entries) {
      if (e.name === ".git") {
        // Discovery uses the presence of this marker to separate projects.
        fileEntries.push({ rel: path.relative(rootReal, path.join(dir, e.name)), statSig: "project" });
        continue;
      }
      if (e.name === "node_modules" && e.isDirectory()) continue;
      const full = path.join(dir, e.name);
      const atPluginRoot = dir === pluginRootReal;
      const docsDirectory = atPluginRoot && e.name === "docs" && e.isDirectory();
      if (atPluginRoot && !PLUGIN_CACHE_ENTRIES.has(e.name) && !docsDirectory &&
          !(e.name === "README.md" && e.isFile())) continue;
      if (pluginRootReal && dir === path.join(pluginRootReal, ".codex-plugin") && e.name !== "plugin.json") continue;
      if (pluginDocs && !(e.isDirectory() && isPluginDocumentPart(e.name)) &&
          !(e.isFile() && isPluginDocumentPath("docs/" + e.name))) continue;
      if (path.resolve(full) === cacheReal) continue;
      const rel = path.relative(rootReal, full).split(path.sep).join("/");
      if (e.isSymbolicLink()) {
        try {
          const linkTarget = fs.readlinkSync(full);
          // Discovery can reach an otherwise ignored directory via an in-root
          // alias. Bypass caching instead of hashing an excluded subtree.
          const resolved = fs.realpathSync(full);
          if (isWithinRoot(scanRoot, resolved) && path.relative(scanRoot, resolved)
            .split(path.sep).some(part => part === "node_modules" || part === ".git")) {
            hasUnhashedAlias = true;
          }
          fileEntries.push({ rel, statSig: `symlink:${linkTarget}` });
        } catch (error) {
          fileEntries.push({ rel, statSig: linkFailureReason(error) });
        }
      } else if (e.isDirectory()) {
        if (!pluginDocs && !docsDirectory) fileEntries.push({ rel, statSig: "directory" });
        walk(full, pluginDocs || docsDirectory);
      } else if (e.isFile()) {
        try {
          const content = fs.readFileSync(full);
          const contentHash = crypto
            .createHash("sha256")
            .update(content)
            .digest("hex");
          fileEntries.push({ rel, statSig: `file:${contentHash}` });
        } catch {
          fileEntries.push({ rel, statSig: "unreadable-file" });
        }
      }
    }
  }

  if (pluginRootReal !== undefined) {
    walk(pluginRootReal);
  } else if (rootStat.isFile()) {
    walk(path.dirname(rootReal));
  } else {
    walk(rootReal);
  }

  if (hasUnhashedAlias) return undefined;
  fileEntries.sort((a, b) => compareCodepoint(a.rel, b.rel));
  for (const item of fileEntries) {
    hash.update(`${item.rel}=${item.statSig}\n`);
  }
  return hash.digest("hex");
}

export interface IncrementalScanResult {
  report: ScanReport;
  cacheHit: boolean;
  rebuiltCache: boolean;
}

/**
 * Content-addressed incremental scan for built-in rules with automatic invalidation
 * and corruption recovery (SP-30). Explicit rule lists bypass the cache.
 */
export function inspectTargetWithCache(
  targetPath: string,
  options: IncrementalScanOptions
): IncrementalScanResult {
  const signature = options.rules === undefined
    ? computeWorkspaceSignature(targetPath, options)
    : undefined;

  let rebuiltCache = false;
  if (signature !== undefined && fs.existsSync(options.cacheFile)) {
    try {
      const raw = fs.readFileSync(options.cacheFile, "utf8");
      const cached = JSON.parse(raw) as Partial<CacheFilePayload>;
      if (
        cached.cacheSchemaVersion === CACHE_SCHEMA_VERSION &&
        cached.toolVersion === TOOL_VERSION &&
        cached.ruleSetVersion === RULE_SET_VERSION &&
        cached.signature === signature &&
        cached.report
      ) {
        return { report: cached.report, cacheHit: true, rebuiltCache: false };
      }
    } catch {
      rebuiltCache = true;
    }
  }

  const { mode, strict, pluginRoot } = options;
  const discovery = discoverTarget(targetPath, { mode, strict, pluginRoot });
  const engine = new RuleEngine(options.rules ?? getDefaultRules());
  const report = engine.run(discovery, options.config);

  if (signature === undefined || (pluginRoot !== undefined && discovery.errors.length > 0)) {
    return { report, cacheHit: false, rebuiltCache: false };
  }

  const payload: CacheFilePayload = {
    cacheSchemaVersion: CACHE_SCHEMA_VERSION,
    toolVersion: TOOL_VERSION,
    ruleSetVersion: RULE_SET_VERSION,
    signature,
    report
  };
  fs.mkdirSync(path.dirname(options.cacheFile), { recursive: true });
  fs.writeFileSync(
    options.cacheFile,
    JSON.stringify(payload, null, 2) + "\n",
    "utf8"
  );

  return { report, cacheHit: false, rebuiltCache };
}
