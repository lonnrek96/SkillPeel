import type { SkillRuleDefinition } from "../../core/engine/ruleEngine.js";
import {
  buildSkillReferenceGraph,
  type SkillReferenceGraph
} from "../../core/graph/referenceGraph.js";
import type { Finding, SkillRecord } from "../../core/model/types.js";
import { verifiedPluginDocument, verifiedSibling } from "../../core/discovery/plugin.js";

// WeakMap cache so multiple REF rules share one graph build per SkillRecord instance
const graphCache = new WeakMap<SkillRecord, SkillReferenceGraph>();

export function getOrBuildSkillGraph(skill: SkillRecord): SkillReferenceGraph {
  let cached = graphCache.get(skill);
  if (!cached) {
    cached = buildSkillReferenceGraph(skill);
    graphCache.set(skill, cached);
  }
  return cached;
}

export const refMissingTargetRule: SkillRuleDefinition = {
  id: "REF001",
  category: "integrity",
  standard: "agent-skills",
  scope: "skill",
  defaultSeverity: "P1",
  summary: "Local Markdown reference points to a missing file or directory.",
  run({ skill }) {
    if (!skill.entryFile) return [];
    const graph = getOrBuildSkillGraph(skill);
    return graph.missing.map((item) => ({
      ruleId: "REF001",
      category: "integrity",
      standard: "agent-skills",
      severity: "P1",
      confidence: "confirmed",
      status: "error",
      skillId: skill.id,
      message: `Missing referenced ${item.resolvedSkillPath.endsWith("/") ? "directory" : "file"} '${item.resolvedRelativePath}' (referenced as '${item.reference.rawTarget}').`,
      location: item.reference.location,
      evidence: [
        {
          location: item.reference.location,
          label: `missing target '${item.resolvedRelativePath}'`
        }
      ],
      suggestion: `Create '${item.resolvedRelativePath}' or fix the link target in '${item.reference.sourceFile}'.`,
      meta: {
        rawTarget: item.reference.rawTarget,
        missingPath: item.resolvedRelativePath
      }
    }));
  }
};

const IGNORED_ORPHAN_FILENAMES = new Set([
  "license",
  "license.txt",
  "license.md",
  "notice",
  "notice.txt",
  ".ds_store"
]);

function isMetadataPackagingFile(skillRelativePath: string): boolean {
  const base = skillRelativePath.split("/").pop()?.toLowerCase() ?? "";
  return IGNORED_ORPHAN_FILENAMES.has(base);
}

export const refOrphanResourceRule: SkillRuleDefinition = {
  id: "REF002",
  category: "integrity",
  standard: "skillpeel",
  scope: "skill",
  defaultSeverity: "P3",
  summary: "Resource inside skill directory has no static incoming reference (candidate only).",
  run({ skill }) {
    if (!skill.entryFile) return [];
    const graph = getOrBuildSkillGraph(skill);
    const hasDynamic = graph.dynamic.length > 0;
    return graph.orphanCandidates
      .filter((res) => !isMetadataPackagingFile(res.skillRelativePath) &&
        !(skill.plugin && res.skillRelativePath === "agents/openai.yaml") &&
        res.relativePath !== skill.frontmatter.fields.name?.location.file)
      .map((res) => {
      const loc = {
        file: res.relativePath,
        line: 1,
        column: 1
      };
      const evidence = [
        { location: loc, label: "no static incoming reference" },
        ...graph.dynamic.slice(0, 3).map((dyn) => ({
          location: dyn.location,
          label: `dynamic reference '${dyn.rawTarget}'`
        }))
      ];
      return {
        ruleId: "REF002",
        category: "integrity",
        standard: "skillpeel",
        severity: "P3",
        confidence: "needs-review",
        status: "needs-review",
        skillId: skill.id,
        message: hasDynamic
          ? `Candidate unreferenced resource '${res.relativePath}' (skill contains dynamic references; verify before removing).`
          : `Candidate unreferenced resource '${res.relativePath}' (not linked from SKILL.md or reachable docs).`,
        location: loc,
        evidence,
        suggestion:
          "Review whether this file is loaded dynamically or should be linked from SKILL.md. SkillPeel never deletes files.",
        meta: {
          candidateOnly: true,
          hasDynamicReferences: hasDynamic
        }
      };
    });
  }
};

export const refCaseMismatchRule: SkillRuleDefinition = {
  id: "REF003",
  category: "integrity",
  standard: "skillpeel",
  scope: "skill",
  defaultSeverity: "P2",
  summary: "Local reference differs in letter casing from the actual file on disk.",
  run({ skill }) {
    if (!skill.entryFile) return [];
    const graph = getOrBuildSkillGraph(skill);
    return graph.caseMismatches.map((item) => ({
      ruleId: "REF003",
      category: "integrity",
      standard: "skillpeel",
      severity: "P2",
      confidence: "unknown",
      status: "unknown",
      skillId: skill.id,
      message: `Case mismatch: '${item.reference.rawTarget}' matches '${item.actualResource.relativePath}' only on case-insensitive filesystems.`,
      location: item.reference.location,
      evidence: [
        {
          location: item.reference.location,
          label: `referenced as '${item.reference.rawTarget}'`
        },
        {
          location: {
            file: item.actualResource.relativePath,
            line: 1,
            column: 1
          },
          label: `actual path '${item.actualResource.relativePath}'`
        }
      ],
      suggestion: `Update the link to match the exact path casing '${item.actualResource.skillRelativePath}'.`,
      meta: {
        expectedPath: item.expectedSkillPath,
        actualPath: item.actualResource.relativePath
      }
    }));
  }
};

export const refCycleRule: SkillRuleDefinition = {
  id: "REF004",
  category: "integrity",
  standard: "skillpeel",
  scope: "skill",
  defaultSeverity: "P3",
  summary: "Reference cycle detected between Markdown documents (traversal stopped cleanly).",
  run({ skill }) {
    if (!skill.entryFile) return [];
    const graph = getOrBuildSkillGraph(skill);
    return graph.cycles.map((cycle) => ({
      ruleId: "REF004",
      category: "integrity",
      standard: "skillpeel",
      severity: "P3",
      confidence: "confirmed",
      status: "info",
      skillId: skill.id,
      message: `Reference cycle detected: ${cycle.path.join(" -> ")}. Traversal stopped cleanly.`,
      location: cycle.closingReference.location,
      evidence: [
        {
          location: cycle.closingReference.location,
          label: `cycle back-edge '${cycle.closingReference.rawTarget}'`
        }
      ],
      meta: {
        cyclePath: cycle.path
      }
    }));
  }
};

export const refDynamicTargetRule: SkillRuleDefinition = {
  id: "REF005",
  category: "integrity",
  standard: "skillpeel",
  scope: "skill",
  defaultSeverity: "P3",
  summary: "Dynamic or templated local reference cannot be verified statically.",
  run({ skill }) {
    if (!skill.entryFile) return [];
    const graph = getOrBuildSkillGraph(skill);
    return graph.dynamic.map((ref) => ({
      ruleId: "REF005",
      category: "integrity",
      standard: "skillpeel",
      severity: "P3",
      confidence: "unknown",
      status: "unknown",
      skillId: skill.id,
      message: `Dynamic reference '${ref.rawTarget}' cannot be statically verified.`,
      location: ref.location,
      evidence: [
        {
          location: ref.location,
          label: "dynamic template target"
        }
      ],
      suggestion:
        "Ensure referenced files exist for all runtime placeholder values."
    }));
  }
};

export const refEscapingTargetRule: SkillRuleDefinition = {
  id: "REF006",
  category: "integrity",
  standard: "agent-skills",
  scope: "skill",
  defaultSeverity: "P1",
  summary: "Local reference uses an absolute path or escapes the skill root directory.",
  run({ skill }) {
    if (!skill.entryFile) return [];
    const graph = getOrBuildSkillGraph(skill);
    return graph.escaping.map((item): Finding => {
      const sibling = verifiedSibling(skill, item.reference);
      const target = sibling ?? verifiedPluginDocument(skill, item.reference);
      if (target && skill.plugin) {
        const { location, rawTarget } = item.reference;
        return {
          ruleId: "REF006", category: "integrity", standard: "platform-advisory",
          severity: "P2", confidence: "confirmed", status: "warning", skillId: skill.id,
          message: `Reference '${rawTarget}' resolves inside plugin '${skill.plugin.name}' and depends on ${sibling ? "a sibling skill" : "a shared package document"}.`,
          location,
          evidence: [{ location, label: `verified ${sibling ? "sibling" : "plugin document"} '${target}'` }],
          suggestion: sibling
            ? "Keep the skills together or include the referenced resource when exporting separately."
            : "Keep the document with the plugin or include it when exporting the skill separately.",
          meta: { reason: sibling ? "plugin-sibling" : "plugin-document", plugin: skill.plugin.name, target, rawTarget }
        };
      }
      return {
        ruleId: "REF006",
        category: "integrity",
        standard: "agent-skills",
        severity: "P1",
        confidence: "confirmed",
        status: "error",
        skillId: skill.id,
        message:
          item.reason === "absolute-path"
            ? `Local reference '${item.reference.rawTarget}' uses a non-portable absolute path.`
            : `Local reference '${item.reference.rawTarget}' escapes outside the skill directory.`,
        location: item.reference.location,
        evidence: [
          {
            location: item.reference.location,
            label: item.reason
          }
        ],
        suggestion:
          "Use a relative path pointing to a resource inside the skill directory.",
        meta: {
          reason: item.reason
        }
      };
    });
  }
};

export const integrityRules: SkillRuleDefinition[] = [
  refMissingTargetRule,
  refOrphanResourceRule,
  refCaseMismatchRule,
  refCycleRule,
  refDynamicTargetRule,
  refEscapingTargetRule
];
