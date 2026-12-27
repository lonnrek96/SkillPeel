import fs from "node:fs";
import path from "node:path";
import type {
  ExtractedReference,
  SkillRecord,
  SkillResource
} from "../model/types.js";
import { extractMarkdownReferences } from "../parser/markdownRefs.js";
import { compareCodepoint, splitLinesPreserveInfo } from "../utils/paths.js";

export interface ReferenceEdge {
  fromFile: string;
  toFile: string;
  reference: ExtractedReference;
}

export interface MissingReference {
  reference: ExtractedReference;
  resolvedRelativePath: string;
  resolvedSkillPath: string;
}

export interface CaseMismatchReference {
  reference: ExtractedReference;
  expectedSkillPath: string;
  actualResource: SkillResource;
}

export interface ReferenceCycle {
  /** POSIX scan-root-relative path cycle, e.g. ["report/docs/a.md", "report/docs/b.md", "report/docs/a.md"] */
  path: string[];
  closingReference: ExtractedReference;
}

export interface EscapingReference {
  reference: ExtractedReference;
  reason: "absolute-path" | "outside-skill-root";
}

export interface SkillReferenceGraph {
  skillId: string;
  edges: ReferenceEdge[];
  reachableSkillPaths: Set<string>;
  missing: MissingReference[];
  caseMismatches: CaseMismatchReference[];
  cycles: ReferenceCycle[];
  dynamic: ExtractedReference[];
  escaping: EscapingReference[];
  orphanCandidates: SkillResource[];
}

function joinSkillToScanPath(skillRootRel: string, skillRelPath: string): string {
  if (skillRootRel === "." || skillRootRel === "") {
    return skillRelPath;
  }
  return path.posix.join(skillRootRel, skillRelPath);
}

/**
 * Build a full, cycle-safe reference graph for a single skill.
 * Reads only discovered readable Markdown resources inside the skill; never writes or executes anything.
 */
export function buildSkillReferenceGraph(
  skill: SkillRecord,
  readMarkdownOverride?: (resource: SkillResource) => string | null
): SkillReferenceGraph {
  const edges: ReferenceEdge[] = [];
  const reachableSkillPaths = new Set<string>();
  const caseInsensitiveReachable = new Set<string>();
  const missing: MissingReference[] = [];
  const caseMismatches: CaseMismatchReference[] = [];
  const cycles: ReferenceCycle[] = [];
  const dynamic: ExtractedReference[] = [];
  const escaping: EscapingReference[] = [];

  if (!skill.entryFile) {
    return {
      skillId: skill.id,
      edges,
      reachableSkillPaths,
      missing,
      caseMismatches,
      cycles,
      dynamic,
      escaping,
      orphanCandidates: skill.resources.slice()
    };
  }

  // The SkillHub and Hermes adapters can supply a different entry filename.
  // Resolve self-links and relative resources from the actual entry.
  const entryPath = path.posix.relative(skill.rootRelativePath, skill.entryFile);
  const exactResourceMap = new Map<string, SkillResource>();
  const lowerResourceMap = new Map<string, SkillResource[]>();

  function indexTarget(key: string, res: SkillResource): void {
    exactResourceMap.set(key, res);
    const lower = key.toLowerCase();
    const list = lowerResourceMap.get(lower);
    if (list) {
      list.push(res);
    } else {
      lowerResourceMap.set(lower, [res]);
    }
  }

  for (const res of skill.resources) indexTarget(res.skillRelativePath, res);
  // A trailing slash requires a directory. A link to one does not load its files.
  for (const dir of skill.directories ?? []) {
    indexTarget(dir.skillRelativePath, dir);
    indexTarget(dir.skillRelativePath + "/", dir);
  }

  const expandedNodes = new Set<string>();
  const seenCycles = new Set<string>();

  function readMarkdownRefs(res: SkillResource): ExtractedReference[] {
    if (!res.isMarkdown || !res.readable) {
      return [];
    }
    let content: string | null = null;
    if (readMarkdownOverride) {
      content = readMarkdownOverride(res);
    } else {
      try {
        content = fs.readFileSync(res.absolutePath, "utf8");
      } catch {
        content = null;
      }
    }
    if (content === null) {
      return [];
    }
    const { lines } = splitLinesPreserveInfo(content);
    return extractMarkdownReferences(res.relativePath, lines, 1);
  }

  function visitNode(
    nodeSkillPath: string,
    nodeScanPath: string,
    refs: ExtractedReference[],
    stackSkillPaths: string[],
    stackScanPaths: string[]
  ): void {
    expandedNodes.add(nodeSkillPath);
    const sourceDir = path.posix.dirname(nodeSkillPath);

    for (const ref of refs) {
      if (ref.isExternal || ref.isFragmentOnly) {
        continue;
      }
      if (ref.isDynamic) {
        dynamic.push(ref);
        continue;
      }
      if (ref.isAbsolutePath) {
        escaping.push({ reference: ref, reason: "absolute-path" });
        continue;
      }

      let normalizedTarget = path.posix.normalize(
        sourceDir === "."
          ? ref.cleanedTarget
          : path.posix.join(sourceDir, ref.cleanedTarget)
      );

      if (
        normalizedTarget === ".." ||
        normalizedTarget.startsWith("../") ||
        path.posix.isAbsolute(normalizedTarget)
      ) {
        escaping.push({ reference: ref, reason: "outside-skill-root" });
        continue;
      }

      // A terminal "/." also requires a directory even though normalize drops it.
      if (/\/\.{1,2}$/.test(ref.cleanedTarget) && !normalizedTarget.endsWith("/")) {
        normalizedTarget += "/";
      }

      if (normalizedTarget === entryPath) {
        edges.push({
          fromFile: nodeScanPath,
          toFile: skill.entryFile!,
          reference: ref
        });
        const cycleIdx = stackSkillPaths.indexOf(entryPath);
        if (cycleIdx !== -1) {
          const cyclePath = [...stackScanPaths.slice(cycleIdx), skill.entryFile!];
          const key = cyclePath.join(" -> ");
          if (!seenCycles.has(key)) {
            seenCycles.add(key);
            cycles.push({ path: cyclePath, closingReference: ref });
          }
        }
        continue;
      }

      const exactTarget = exactResourceMap.get(normalizedTarget);
      if (exactTarget) {
        reachableSkillPaths.add(exactTarget.skillRelativePath);
        edges.push({
          fromFile: nodeScanPath,
          toFile: exactTarget.relativePath,
          reference: ref
        });

        const cycleIdx = stackSkillPaths.indexOf(exactTarget.skillRelativePath);
        if (cycleIdx !== -1) {
          const cyclePath = [
            ...stackScanPaths.slice(cycleIdx),
            exactTarget.relativePath
          ];
          const key = cyclePath.join(" -> ");
          if (!seenCycles.has(key)) {
            seenCycles.add(key);
            cycles.push({ path: cyclePath, closingReference: ref });
          }
          continue;
        }

        if (
          exactTarget.isMarkdown &&
          exactTarget.readable &&
          !expandedNodes.has(exactTarget.skillRelativePath)
        ) {
          const childRefs = readMarkdownRefs(exactTarget);
          visitNode(
            exactTarget.skillRelativePath,
            exactTarget.relativePath,
            childRefs,
            [...stackSkillPaths, exactTarget.skillRelativePath],
            [...stackScanPaths, exactTarget.relativePath]
          );
        }
        continue;
      }

      // Check case-insensitive match (critical on macOS/Windows filesystems)
      const lowerMatches = lowerResourceMap.get(normalizedTarget.toLowerCase());
      if (lowerMatches && lowerMatches.length > 0) {
        const sortedMatches = lowerMatches
          .slice()
          .sort((a, b) => compareCodepoint(a.relativePath, b.relativePath));
        const actual = sortedMatches[0]!;
        caseInsensitiveReachable.add(actual.skillRelativePath);
        caseMismatches.push({
          reference: ref,
          expectedSkillPath: normalizedTarget,
          actualResource: actual
        });
        continue;
      }

      // Confirmed missing target
      missing.push({
        reference: ref,
        resolvedSkillPath: normalizedTarget,
        resolvedRelativePath: joinSkillToScanPath(
          skill.rootRelativePath,
          normalizedTarget
        )
      });
    }
  }

  visitNode(entryPath, skill.entryFile, skill.references, [entryPath], [
    skill.entryFile
  ]);

  const orphanCandidates = skill.resources
    .filter(
      (res) =>
        !reachableSkillPaths.has(res.skillRelativePath) &&
        !caseInsensitiveReachable.has(res.skillRelativePath)
    )
    .sort((a, b) => compareCodepoint(a.relativePath, b.relativePath));

  return {
    skillId: skill.id,
    edges,
    reachableSkillPaths,
    missing,
    caseMismatches,
    cycles,
    dynamic,
    escaping,
    orphanCandidates
  };
}
