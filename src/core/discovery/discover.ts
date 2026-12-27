import fs from "node:fs";
import path from "node:path";
import {
  adaptSkillForPlatform,
  detectUnsupportedFormatsInDir
} from "../../adapters/registry.js";
import type {
  DiscoveryResult,
  SkillRecord,
  SkillResource,
  SkippedEntry
} from "../model/types.js";
import { parseSkillDocument } from "../parser/skillParser.js";
import { directoryResource } from "./directoryResource.js";
import { detectPlugin } from "./plugin.js";
import { detectSourceInstall } from "./sourceInstall.js";
import {
  compareCodepoint,
  isWithinRoot,
  sanitizeTargetLabel,
  toRelativePosix
} from "../utils/paths.js";

const DEFAULT_IGNORED_DIRS = new Set([".git", "node_modules"]);
const SKILL_ENTRY_FILENAME = "SKILL.md";

export interface DiscoverOptions {
  mode: "check" | "scan";
  /** Enforce standalone portability even for packages or source installers. */
  strict?: boolean;
  /** Authorize a single skill check to inspect its enclosing package. */
  pluginRoot?: string;
  ignoredDirs?: Set<string>;
}

function makeUnreadableSkill(params: {
  id: string;
  dirName: string;
  rootRelativePath: string;
  entryFile: string | null;
  code: "missing-entry" | "unreadable-entry";
  message: string;
  resources: SkillResource[];
}): SkillRecord {
  return {
    id: params.id,
    dirName: params.dirName,
    rootRelativePath: params.rootRelativePath,
    entryFile: params.entryFile,
    platform: "agent-skills",
    scope: "local",
    parseStatus: params.code === "missing-entry" ? "missing-entry" : "unreadable",
    parseIssues: [
      {
        code: params.code,
        message: params.message,
        location: params.entryFile
          ? { file: params.entryFile, line: 1, column: 1 }
          : undefined
      }
    ],
    lineEnding: "none",
    frontmatter: {
      status: "missing",
      raw: null,
      startLine: null,
      endLine: null,
      data: null,
      fields: {},
      errors: []
    },
    body: {
      text: "",
      startLine: 1,
      lines: []
    },
    resources: params.resources,
    references: []
  };
}

function collectResources(
  skillRootReal: string,
  scanRootReal: string,
  ignoredDirs: Set<string>,
  skipped: SkippedEntry[]
): { resources: SkillResource[]; directories: SkillResource[] } {
  const resources: SkillResource[] = [];
  const directories: SkillResource[] = [];
  const visitedDirs = new Set<string>([skillRootReal]);

  function walk(dirPath: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch (err) {
      skipped.push({
        path: toRelativePosix(scanRootReal, dirPath),
        reason: "unreadable",
        detail: err instanceof Error ? err.message : String(err)
      });
      return;
    }

    directories.push(directoryResource(scanRootReal, skillRootReal, dirPath));
    entries.sort((a, b) => compareCodepoint(a.name, b.name));

    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      const relFromScan = toRelativePosix(scanRootReal, fullPath);

      if (entry.isDirectory() && ignoredDirs.has(entry.name)) {
        continue;
      }

      if (entry.isSymbolicLink()) {
        let resolved: string;
        try {
          resolved = fs.realpathSync(fullPath);
        } catch (err) {
          skipped.push({
            path: relFromScan,
            reason: "broken-symlink",
            detail: err instanceof Error ? err.message : String(err)
          });
          continue;
        }
        if (!isWithinRoot(scanRootReal, resolved)) {
          skipped.push({
            path: relFromScan,
            reason: "symlink-outside-root",
            detail: "Skipped symlink targeting outside the scan root."
          });
          continue;
        }
        let targetStat: fs.Stats;
        try {
          targetStat = fs.statSync(resolved);
        } catch (err) {
          skipped.push({
            path: relFromScan,
            reason: "unreadable",
            detail: err instanceof Error ? err.message : String(err)
          });
          continue;
        }
        if (targetStat.isDirectory()) {
          if (visitedDirs.has(resolved)) {
            skipped.push({
              path: relFromScan,
              reason: "symlink-cycle",
              detail: "Skipped symlink forming a directory cycle."
            });
            continue;
          }
          visitedDirs.add(resolved);
          walk(resolved);
          continue;
        }
        if (targetStat.isFile()) {
          const skillRel = toRelativePosix(skillRootReal, fullPath);
          if (skillRel === SKILL_ENTRY_FILENAME) {
            continue;
          }
          resources.push({
            relativePath: relFromScan,
            skillRelativePath: skillRel,
            absolutePath: resolved,
            sizeBytes: targetStat.size,
            readable: true,
            isMarkdown: entry.name.toLowerCase().endsWith(".md")
          });
        }
        continue;
      }

      if (entry.isDirectory()) {
        let dirReal: string;
        try {
          dirReal = fs.realpathSync(fullPath);
        } catch (err) {
          skipped.push({
            path: relFromScan,
            reason: "unreadable",
            detail: err instanceof Error ? err.message : String(err)
          });
          continue;
        }
        if (visitedDirs.has(dirReal)) {
          skipped.push({
            path: relFromScan,
            reason: "symlink-cycle",
            detail: "Skipped already-visited directory."
          });
          continue;
        }
        visitedDirs.add(dirReal);
        walk(fullPath);
        continue;
      }

      if (entry.isFile()) {
        const skillRel = toRelativePosix(skillRootReal, fullPath);
        if (skillRel === SKILL_ENTRY_FILENAME) {
          continue;
        }
        let sizeBytes = 0;
        let readable = true;
        let readError: string | undefined;
        try {
          const stat = fs.statSync(fullPath);
          sizeBytes = stat.size;
          fs.accessSync(fullPath, fs.constants.R_OK);
        } catch (err) {
          readable = false;
          readError = err instanceof Error ? err.message : String(err);
          skipped.push({
            path: relFromScan,
            reason: "unreadable",
            detail: readError
          });
        }
        resources.push({
          relativePath: relFromScan,
          skillRelativePath: skillRel,
          absolutePath: fullPath,
          sizeBytes,
          readable,
          readError,
          isMarkdown: entry.name.toLowerCase().endsWith(".md")
        });
      }
    }
  }

  walk(skillRootReal);
  resources.sort((a, b) => compareCodepoint(a.relativePath, b.relativePath));
  return { resources, directories };
}

function loadSkillAtDirectory(
  skillDirReal: string,
  scanRootReal: string,
  ignoredDirs: Set<string>,
  skipped: SkippedEntry[],
  strict: boolean
): SkillRecord {
  const rootRelativePath = toRelativePosix(scanRootReal, skillDirReal);
  const dirName = path.basename(skillDirReal);
  const id = rootRelativePath === "." ? dirName : rootRelativePath;
  const entryFullPath = path.join(skillDirReal, SKILL_ENTRY_FILENAME);
  const entryRelPath = toRelativePosix(scanRootReal, entryFullPath);

  const { resources, directories } = collectResources(
    skillDirReal,
    scanRootReal,
    ignoredDirs,
    skipped
  );

  // Verify entry file exists with exact case and is inside root
  let dirEntries: fs.Dirent[];
  try {
    dirEntries = fs.readdirSync(skillDirReal, { withFileTypes: true });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    skipped.push({
      path: rootRelativePath,
      reason: "unreadable",
      detail
    });
    return makeUnreadableSkill({
      id,
      dirName,
      rootRelativePath,
      entryFile: entryRelPath,
      code: "unreadable-entry",
      message: `Cannot read skill directory: ${detail}`,
      resources
    });
  }

  const entryDirent = dirEntries.find((d) => d.name === SKILL_ENTRY_FILENAME);
  if (!entryDirent) {
    return makeUnreadableSkill({
      id,
      dirName,
      rootRelativePath,
      entryFile: null,
      code: "missing-entry",
      message: `Skill directory '${id}' is missing required SKILL.md entry file.`,
      resources
    });
  }

  if (entryDirent.isSymbolicLink()) {
    let resolved: string;
    try {
      resolved = fs.realpathSync(entryFullPath);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      skipped.push({
        path: entryRelPath,
        reason: "broken-symlink",
        detail
      });
      return makeUnreadableSkill({
        id,
        dirName,
        rootRelativePath,
        entryFile: entryRelPath,
        code: "unreadable-entry",
        message: `SKILL.md is a broken symlink: ${detail}`,
        resources
      });
    }
    if (!isWithinRoot(scanRootReal, resolved)) {
      skipped.push({
        path: entryRelPath,
        reason: "symlink-outside-root",
        detail: "Skipped SKILL.md symlink targeting outside the scan root."
      });
      return makeUnreadableSkill({
        id,
        dirName,
        rootRelativePath,
        entryFile: entryRelPath,
        code: "unreadable-entry",
        message: "SKILL.md symlink targets outside the scan root.",
        resources
      });
    }
  }

  let content: string;
  try {
    content = fs.readFileSync(entryFullPath, "utf8");
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    skipped.push({
      path: entryRelPath,
      reason: "unreadable",
      detail
    });
    return makeUnreadableSkill({
      id,
      dirName,
      rootRelativePath,
      entryFile: entryRelPath,
      code: "unreadable-entry",
      message: `Cannot read SKILL.md: ${detail}`,
      resources
    });
  }

  const firstSegment =
    rootRelativePath === "." ? "local" : rootRelativePath.split("/")[0] ?? "local";

  const parsed = parseSkillDocument({
    id,
    dirName,
    rootRelativePath,
    entryFile: entryRelPath,
    content,
    platform: "agent-skills",
    scope: firstSegment,
    directories,
    resources
  });

  const adapted = adaptSkillForPlatform(parsed, skillDirReal, scanRootReal);
  if (!strict) {
    const install = detectSourceInstall(adapted.skill, skillDirReal);
    if (install) adapted.skill.installTarget = install;
  }
  for (const notice of adapted.unsupportedNotices) {
    skipped.push({
      path: notice.path,
      reason: "unsupported-format",
      detail: `${notice.format}: ${notice.reason}`
    });
  }
  return adapted.skill;
}

function hasExactSkillEntry(dirPath: string): {
  exists: boolean;
  entries?: fs.Dirent[];
  error?: string;
} {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const exists = entries.some((d) => d.name === SKILL_ENTRY_FILENAME);
    return { exists, entries };
  } catch (err) {
    return {
      exists: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export function discoverTarget(
  targetPath: string,
  options: DiscoverOptions
): DiscoveryResult {
  const targetLabel = sanitizeTargetLabel(targetPath);
  const ignoredDirs = options.ignoredDirs ?? DEFAULT_IGNORED_DIRS;
  const skipped: SkippedEntry[] = [];
  const errors: Array<{ code: string; message: string; path: string }> = [];

  let resolvedTarget: string;
  try {
    resolvedTarget = fs.realpathSync(targetPath);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const code =
      err && typeof err === "object" && "code" in err && err.code === "EACCES"
        ? "unreadable-target"
        : "missing-target";
    errors.push({
      code,
      message: `Unable to access target '${targetLabel}': ${detail}`,
      path: targetLabel
    });
    return {
      mode: options.mode,
      targetLabel,
      rootRealPath: null,
      kind: code === "unreadable-target" ? "unreadable-target" : "missing-target",
      skills: [],
      skipped,
      errors
    };
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolvedTarget);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    errors.push({
      code: "unreadable-target",
      message: `Unable to stat target '${targetLabel}': ${detail}`,
      path: targetLabel
    });
    return {
      mode: options.mode,
      targetLabel,
      rootRealPath: resolvedTarget,
      kind: "unreadable-target",
      skills: [],
      skipped,
      errors
    };
  }

  // Allow `check ./my-skill/SKILL.md` by normalizing to parent directory
  let rootRealPath = resolvedTarget;
  if (stat.isFile()) {
    if (path.basename(resolvedTarget) === SKILL_ENTRY_FILENAME) {
      rootRealPath = path.dirname(resolvedTarget);
    } else {
      errors.push({
        code: "invalid-target",
        message: `Target '${targetLabel}' is a file, not a skill directory or SKILL.md.`,
        path: targetLabel
      });
      return {
        mode: options.mode,
        targetLabel,
        rootRealPath: null,
        kind: "missing-target",
        skills: [],
        skipped,
        errors
      };
    }
  } else if (!stat.isDirectory()) {
    errors.push({
      code: "invalid-target",
      message: `Target '${targetLabel}' is not a readable directory.`,
      path: targetLabel
    });
    return {
      mode: options.mode,
      targetLabel,
      rootRealPath: null,
      kind: "unreadable-target",
      skills: [],
      skipped,
      errors
    };
  }

  const rootCheck = hasExactSkillEntry(rootRealPath);
  if (rootCheck.error) {
    skipped.push({
      path: ".",
      reason: "unreadable",
      detail: rootCheck.error
    });
    errors.push({
      code: "unreadable-target",
      message: `Cannot read directory '${targetLabel}': ${rootCheck.error}`,
      path: "."
    });
    return {
      mode: options.mode,
      targetLabel,
      rootRealPath,
      kind: "unreadable-target",
      skills: [],
      skipped,
      errors
    };
  }

  // Never search above the supplied scan boundary for a manifest. A single
  // skill can opt into a wider boundary only by naming its exact package.
  const plugin = options.pluginRoot !== undefined && !options.strict && rootCheck.exists
    ? detectPlugin(rootRealPath, rootRealPath, options.pluginRoot)
    : undefined;
  if (options.pluginRoot !== undefined && !plugin) {
    const detail = "Expected one skill under the specified plugin root with a valid manifest and strict mode off.";
    errors.push({ code: "invalid-plugin-root", message: detail, path: targetLabel });
    skipped.push({ path: ".", reason: "unsupported-format", detail });
    return {
      mode: options.mode, targetLabel, rootRealPath, kind: "single-skill",
      skills: [], skipped, errors
    };
  }

  // Case 1: Single skill directory (contains SKILL.md directly, or check mode)
  if (rootCheck.exists || options.mode === "check") {
    const skill = loadSkillAtDirectory(
      rootRealPath,
      rootRealPath,
      ignoredDirs,
      skipped,
      options.strict === true
    );
    if (plugin) skill.plugin = plugin;
    return {
      mode: options.mode,
      targetLabel,
      rootRealPath,
      kind: "single-skill",
      skills: [skill],
      skipped,
      errors
    };
  }

  // Case 2: Skill collection directory (scan mode)
  const skills: SkillRecord[] = [];
  const visitedDirs = new Set<string>([rootRealPath]);

  function walkCollection(dirPath: string): void {
    const check = hasExactSkillEntry(dirPath);
    if (check.error) {
      skipped.push({
        path: toRelativePosix(rootRealPath, dirPath),
        reason: "unreadable",
        detail: check.error
      });
      return;
    }

    if (check.exists) {
      const skill = loadSkillAtDirectory(dirPath, rootRealPath, ignoredDirs, skipped, options.strict === true);
      if (!options.strict) {
        const plugin = detectPlugin(dirPath, rootRealPath);
        if (plugin) skill.plugin = plugin;
      }
      skills.push(skill);
      return;
    }

    const entries = (check.entries ?? []).slice().sort((a, b) =>
      compareCodepoint(a.name, b.name)
    );

    for (const notice of detectUnsupportedFormatsInDir(dirPath, rootRealPath)) {
      skipped.push({
        path: notice.path,
        reason: "unsupported-format",
        detail: `${notice.format}: ${notice.reason}`
      });
    }

    for (const entry of entries) {
      if (ignoredDirs.has(entry.name)) {
        continue;
      }

      const childPath = path.join(dirPath, entry.name);
      const childRel = toRelativePosix(rootRealPath, childPath);

      if (entry.isSymbolicLink()) {
        let resolved: string;
        try {
          resolved = fs.realpathSync(childPath);
        } catch (err) {
          skipped.push({
            path: childRel,
            reason: "broken-symlink",
            detail: err instanceof Error ? err.message : String(err)
          });
          continue;
        }
        if (!isWithinRoot(rootRealPath, resolved)) {
          skipped.push({
            path: childRel,
            reason: "symlink-outside-root",
            detail: "Skipped symlink targeting outside the scan root."
          });
          continue;
        }
        let targetStat: fs.Stats;
        try {
          targetStat = fs.statSync(resolved);
        } catch (err) {
          skipped.push({
            path: childRel,
            reason: "unreadable",
            detail: err instanceof Error ? err.message : String(err)
          });
          continue;
        }
        if (!targetStat.isDirectory()) {
          continue;
        }
        if (visitedDirs.has(resolved)) {
          skipped.push({
            path: childRel,
            reason: "symlink-cycle",
            detail: "Skipped symlink forming a directory cycle."
          });
          continue;
        }
        visitedDirs.add(resolved);
        walkCollection(resolved);
        continue;
      }

      if (entry.isDirectory()) {
        let dirReal: string;
        try {
          dirReal = fs.realpathSync(childPath);
        } catch (err) {
          skipped.push({
            path: childRel,
            reason: "unreadable",
            detail: err instanceof Error ? err.message : String(err)
          });
          continue;
        }
        if (visitedDirs.has(dirReal)) {
          skipped.push({
            path: childRel,
            reason: "symlink-cycle",
            detail: "Skipped already-visited directory."
          });
          continue;
        }
        visitedDirs.add(dirReal);
        walkCollection(childPath);
      }
    }
  }

  walkCollection(rootRealPath);
  skills.sort((a, b) => compareCodepoint(a.id, b.id));
  skipped.sort((a, b) => compareCodepoint(a.path, b.path));

  return {
    mode: options.mode,
    targetLabel,
    rootRealPath,
    kind: skills.length === 0 ? "empty" : "skill-collection",
    skills,
    skipped,
    errors
  };
}
