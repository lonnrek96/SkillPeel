import type { CollectionRuleDefinition } from "../../core/engine/ruleEngine.js";
import type { Finding } from "../../core/model/types.js";
import {
  analyzeSkillOverlaps,
  similarityThreshold
} from "../../core/analysis/overlapAnalyzer.js";

export const conflictSameScopeNameRule: CollectionRuleDefinition = {
  id: "CONFLICT001",
  category: "conflict",
  standard: "skillpeel",
  scope: "collection",
  defaultSeverity: "P2",
  summary:
    "Two skills in the same visible scope declare the same name (review candidate).",
  run({ skills, config, getOverlaps }) {
    const pairs = (getOverlaps?.() ?? analyzeSkillOverlaps(skills)).filter(
      (p) => p.relation === "same-scope-same-name"
    );
    return pairs.map((p): Finding => ({
      ruleId: "CONFLICT001",
      category: "conflict",
      standard: "skillpeel",
      severity: config.severity,
      confidence: "needs-review",
      status: "needs-review",
      skillId: p.left.id,
      message: `Same-scope duplicate name '${p.sharedTerms[0]}' between '${p.left.id}' and '${p.right.id}' (scope '${p.left.scope}').`,
      location: p.evidence[0]?.location,
      evidence: p.evidence,
      suggestion:
        "Verify whether both skills are loaded in the same scope; rename one or separate their scopes.",
      meta: {
        relation: p.relation,
        scope: p.left.scope,
        sourceSkill: p.left.id,
        targetSkill: p.right.id,
        sourceEntry: p.left.entryFile,
        targetEntry: p.right.entryFile
      }
    }));
  }
};

export const conflictTriggerOverlapRule: CollectionRuleDefinition = {
  id: "CONFLICT002",
  category: "conflict",
  standard: "skillpeel",
  scope: "collection",
  defaultSeverity: "P2",
  summary:
    "Two skills in the same scope have overlapping trigger descriptions (review candidate, not an automatic error).",
  run({ skills, config, getOverlaps }) {
    const pairs = (
      getOverlaps?.() ??
      analyzeSkillOverlaps(skills, similarityThreshold(config.options))
    ).filter((p) => p.relation === "trigger-overlap");
    return pairs.map((p): Finding => ({
      ruleId: "CONFLICT002",
      category: "conflict",
      standard: "skillpeel",
      severity: config.severity,
      confidence: "needs-review",
      status: "needs-review",
      skillId: p.left.id,
      message: `Trigger overlap candidate between '${p.left.id}' and '${p.right.id}' (shared: ${p.sharedTerms.slice(0, 6).join(", ")}).`,
      location: p.evidence[0]?.location,
      evidence: p.evidence,
      suggestion:
        "Clarify selection boundaries or add explicit exclusion clauses; run competition evals before removing either skill.",
      meta: {
        relation: p.relation,
        scope: p.left.scope,
        similarity: p.similarity,
        sharedTerms: p.sharedTerms,
        sourceSkill: p.left.id,
        targetSkill: p.right.id,
        sourceEntry: p.left.entryFile,
        targetEntry: p.right.entryFile,
        leftExclusions: p.leftExclusionHints,
        rightExclusions: p.rightExclusionHints
      }
    }));
  }
};

export const conflictCrossScopeCopyRule: CollectionRuleDefinition = {
  id: "CONFLICT003",
  category: "conflict",
  standard: "skillpeel",
  scope: "collection",
  defaultSeverity: "P3",
  summary:
    "Skills share the same name across different scopes/platforms (visibility unknown).",
  run({ skills, config, getOverlaps }) {
    const pairs = (getOverlaps?.() ?? analyzeSkillOverlaps(skills)).filter(
      (p) => p.relation === "cross-scope-copy"
    );
    return pairs.map((p): Finding => ({
      ruleId: "CONFLICT003",
      category: "conflict",
      standard: "skillpeel",
      severity: config.severity,
      confidence: "unknown",
      status: "unknown",
      skillId: p.left.id,
      // Keep fingerprints stable where the original scope labels already distinguish the copies.
      message: p.left.scope === p.right.scope
        ? `Cross-scope copy of '${p.sharedTerms[0]}' between '${p.left.id}' (platform '${p.left.platform}', scope '${p.left.scope}') and '${p.right.id}' (platform '${p.right.platform}', scope '${p.right.scope}'). Simultaneous visibility is unknown.`
        : `Cross-scope copy of '${p.sharedTerms[0]}' across scopes '${p.left.scope}' ('${p.left.id}') and '${p.right.scope}' ('${p.right.id}'); simultaneous visibility is unknown.`,
      location: p.evidence[0]?.location,
      evidence: p.evidence,
      meta: {
        relation: p.relation,
        leftScope: p.left.scope,
        rightScope: p.right.scope,
        leftPlatform: p.left.platform,
        rightPlatform: p.right.platform,
        sourceSkill: p.left.id,
        targetSkill: p.right.id,
        sourceEntry: p.left.entryFile,
        targetEntry: p.right.entryFile
      }
    }));
  }
};

export const conflictCollaborationObservationRule: CollectionRuleDefinition = {
  id: "CONFLICT004",
  category: "conflict",
  standard: "skillpeel",
  scope: "collection",
  defaultSeverity: "P3",
  summary:
    "Detected intentional collaboration between sibling skills (observation only).",
  run({ skills, config, getOverlaps }) {
    const pairs = (getOverlaps?.() ?? analyzeSkillOverlaps(skills)).filter(
      (p) => p.relation === "intentional-collaboration"
    );
    return pairs.map((p): Finding => ({
      ruleId: "CONFLICT004",
      category: "conflict",
      standard: "skillpeel",
      severity: config.severity,
      confidence: "likely",
      status: "info",
      skillId: p.left.id,
      message: `Intentional collaboration observed between '${p.left.id}' and '${p.right.id}'.`,
      location: p.evidence[0]?.location,
      evidence: p.evidence,
      meta: {
        relation: p.relation,
        sourceSkill: p.left.id,
        targetSkill: p.right.id,
        sourceEntry: p.left.entryFile,
        targetEntry: p.right.entryFile
      }
    }));
  }
};

export const conflictRules: CollectionRuleDefinition[] = [
  conflictSameScopeNameRule,
  conflictTriggerOverlapRule,
  conflictCrossScopeCopyRule,
  conflictCollaborationObservationRule
];
