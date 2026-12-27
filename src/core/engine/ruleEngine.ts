import type {
  DiscoveryResult,
  Finding,
  RuleCategory,
  RuleExecutionError,
  RuleScope,
  RuleStandard,
  ScanCompleteness,
  ScanOutcome,
  ScanReport,
  Severity,
  SkillRecord,
  SkillSummary
} from "../model/types.js";
import {
  resolveRuleConfig,
  type ResolvedRuleConfig,
  type SkillPeelConfig
} from "../config/config.js";
import { compareCodepoint, sanitizeTargetLabel } from "../utils/paths.js";
import {
  analyzeCollectionOverlaps,
  similarityThreshold,
  type SkillOverlapPair
} from "../analysis/overlapAnalyzer.js";
import { assignStableFingerprints } from "../tracking/fingerprint.js";

export const SCHEMA_VERSION = "0.2.0";
export const TOOL_VERSION = "0.1.0-alpha.2";
export const RULE_SET_VERSION = "0.2.3";

const SEVERITY_RANK: Record<Severity, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3
};

export class DuplicateRuleError extends Error {
  readonly ruleId: string;

  constructor(ruleId: string) {
    super(`Duplicate rule ID '${ruleId}' cannot be registered.`);
    this.name = "DuplicateRuleError";
    this.ruleId = ruleId;
  }
}

export interface SkillRuleContext {
  skill: SkillRecord;
  discovery: DiscoveryResult;
  config: ResolvedRuleConfig;
}

export interface CollectionRuleContext {
  /** Lazy, shared only by collection rules in the current engine run. */
  getOverlaps?: () => SkillOverlapPair[];
  skills: SkillRecord[];
  discovery: DiscoveryResult;
  config: ResolvedRuleConfig;
}

export interface SkillRuleDefinition {
  id: string;
  category: RuleCategory;
  standard: RuleStandard;
  scope: "skill";
  defaultSeverity: Severity;
  summary: string;
  run: (ctx: SkillRuleContext) => Finding[];
}

export interface CollectionRuleDefinition {
  id: string;
  category: RuleCategory;
  standard: RuleStandard;
  scope: "collection";
  defaultSeverity: Severity;
  summary: string;
  run: (ctx: CollectionRuleContext) => Finding[];
}

export type RuleDefinition = SkillRuleDefinition | CollectionRuleDefinition;

export function compareFindings(a: Finding, b: Finding): number {
  const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (sevDiff !== 0) return sevDiff;

  const fileDiff = compareCodepoint(
    a.location?.file ?? "",
    b.location?.file ?? ""
  );
  if (fileDiff !== 0) return fileDiff;

  const lineDiff = (a.location?.line ?? 0) - (b.location?.line ?? 0);
  if (lineDiff !== 0) return lineDiff;

  const colDiff = (a.location?.column ?? 0) - (b.location?.column ?? 0);
  if (colDiff !== 0) return colDiff;

  const idDiff = compareCodepoint(a.ruleId, b.ruleId);
  if (idDiff !== 0) return idDiff;

  const skillDiff = compareCodepoint(a.skillId ?? "", b.skillId ?? "");
  if (skillDiff !== 0) return skillDiff;

  return compareCodepoint(a.message, b.message);
}

export class RuleEngine {
  private readonly rules = new Map<string, RuleDefinition>();

  constructor(initialRules: RuleDefinition[] = []) {
    for (const rule of initialRules) {
      this.register(rule);
    }
  }

  register(rule: RuleDefinition): this {
    if (this.rules.has(rule.id)) {
      throw new DuplicateRuleError(rule.id);
    }
    this.rules.set(rule.id, rule);
    return this;
  }

  getRule(ruleId: string): RuleDefinition | undefined {
    return this.rules.get(ruleId);
  }

  listRules(): RuleDefinition[] {
    return Array.from(this.rules.values()).sort((a, b) =>
      compareCodepoint(a.id, b.id)
    );
  }

  run(discovery: DiscoveryResult, config?: SkillPeelConfig): ScanReport {
    let findings: Finding[] = [];
    const ruleErrors: RuleExecutionError[] = [];

    const orderedRules = this.listRules();
    let overlaps: ReturnType<typeof analyzeCollectionOverlaps> | undefined;
    const getOverlaps = (): SkillOverlapPair[] => {
      if (!overlaps) {
        const trigger = this.getRule("CONFLICT002");
        const settings = trigger && resolveRuleConfig(trigger.id, trigger.defaultSeverity, config);
        const threshold = similarityThreshold(settings?.enabled ? settings.options : {});
        overlaps = analyzeCollectionOverlaps(discovery.skills, threshold);
      }
      return overlaps.pairs;
    };

    const ignorePrefixes = config?.ignorePaths ?? [];
    const isIgnored = (finding: Finding): boolean => {
      if (ignorePrefixes.length === 0) return false;
      const target = finding.location?.file ?? finding.skillId ?? "";
      return ignorePrefixes.some(
        (prefix) => target === prefix || target.startsWith(`${prefix}/`)
      );
    };

    for (const rule of orderedRules) {
      const resolved = resolveRuleConfig(rule.id, rule.defaultSeverity, config);
      if (!resolved.enabled) {
        continue;
      }

      if (rule.scope === "skill") {
        for (const skill of discovery.skills) {
          try {
            const emitted = rule.run({
              skill,
              discovery,
              config: resolved
            });
            for (const finding of emitted) {
              const normalizedFinding: Finding = {
                ...finding,
                ruleId: rule.id,
                category: finding.category ?? rule.category,
                standard: finding.standard ?? rule.standard,
                // A single rule can report both a hard defect and a platform
                // advisory. An explicit per-rule severity still takes priority.
                severity: finding.standard === "platform-advisory" && rule.standard !== finding.standard
                  ? resolveRuleConfig(rule.id, finding.severity, config).severity
                  : resolved.severity,
                skillId: finding.skillId ?? skill.id
              };
              if (!isIgnored(normalizedFinding)) {
                findings.push(normalizedFinding);
              }
            }
          } catch (err) {
            ruleErrors.push({
              ruleId: rule.id,
              skillId: skill.id,
              message: err instanceof Error ? err.message : String(err)
            });
          }
        }
      } else {
        try {
          const emitted = rule.run({
            skills: discovery.skills,
            getOverlaps,
            discovery,
            config: resolved
          });
          for (const finding of emitted) {
            const normalizedFinding: Finding = {
              ...finding,
              ruleId: rule.id,
              category: finding.category ?? rule.category,
              standard: finding.standard ?? rule.standard,
              severity: resolved.severity
            };
            if (!isIgnored(normalizedFinding)) {
              findings.push(normalizedFinding);
            }
          }
        } catch (err) {
          ruleErrors.push({
            ruleId: rule.id,
            message: err instanceof Error ? err.message : String(err)
          });
        }
      }
    }

    findings.sort(compareFindings);
    findings = assignStableFingerprints(findings);
    ruleErrors.sort(
      (a, b) =>
        compareCodepoint(a.ruleId, b.ruleId) ||
        compareCodepoint(a.skillId ?? "", b.skillId ?? "") ||
        compareCodepoint(a.message, b.message)
    );

    const discoveryErrors = discovery.errors.map(({ code, path }) => ({
      code, path: sanitizeTargetLabel(path)
    }));
    const hasUnreadableSkip = discovery.skipped.some(
      (s) => s.reason === "unreadable"
    );
    const hasUnreadableSkill = discovery.skills.some(
      (s) => s.parseStatus === "unreadable"
    );

    let completeness: ScanCompleteness = "complete";
    if (discoveryErrors.length > 0) {
      completeness = "failed";
    } else if (
      ruleErrors.length > 0 ||
      hasUnreadableSkip ||
      hasUnreadableSkill
    ) {
      completeness = "incomplete";
    } else if (discovery.kind === "empty" && config?.failOnEmpty) {
      discoveryErrors.push({ code: "no-skills", path: discovery.targetLabel });
      completeness = "failed";
    }

    const bySeverity: Record<Severity, number> = {
      P0: 0,
      P1: 0,
      P2: 0,
      P3: 0
    };
    let needsReviewCount = 0;
    let hasBlockingDefect = false;
    const perSkill = new Map<string, { findingCount: number; errorCount: number }>();

    for (const f of findings) {
      bySeverity[f.severity] += 1;
      if (
        f.confidence === "needs-review" ||
        f.confidence === "unknown" ||
        f.status === "needs-review" ||
        f.status === "unknown"
      ) {
        needsReviewCount += 1;
      }
      const blocking = (
        (f.severity === "P0" || f.severity === "P1") &&
        (f.confidence === "confirmed" || f.confidence === "likely")
      );
      if (blocking) hasBlockingDefect = true;
      if (f.skillId !== undefined) {
        const counts = perSkill.get(f.skillId) ?? { findingCount: 0, errorCount: 0 };
        counts.findingCount += 1;
        if (blocking) counts.errorCount += 1;
        perSkill.set(f.skillId, counts);
      }
    }

    let outcome: ScanOutcome = "pass";
    if (completeness === "failed") {
      outcome = "error";
    } else if (completeness === "incomplete") {
      outcome = "incomplete";
    } else if (hasBlockingDefect) {
      outcome = "needs-fix";
    } else if (findings.length > 0) {
      outcome = "needs-review";
    } else if (discovery.kind === "empty") {
      outcome = "empty";
    }

    const skillsSummary: SkillSummary[] = discovery.skills.map((skill) => {
      const counts = perSkill.get(skill.id);
      const nameVal = skill.frontmatter.data?.["name"];
      return {
        id: skill.id,
        ...(skill.reference && { reference: skill.reference }),
        ...(skill.plugin && { plugin: { name: skill.plugin.name, manifest: skill.plugin.manifest } }),
        name: typeof nameVal === "string" ? nameVal : null,
        entryFile: skill.entryFile,
        platform: skill.platform,
        scope: skill.scope,
        parseStatus: skill.parseStatus,
        resourceCount: skill.resources.length,
        findingCount: counts?.findingCount ?? 0,
        errorCount: counts?.errorCount ?? 0
      };
    });

    const skillsParsed = discovery.skills.filter(
      (s) => s.parseStatus === "ok"
    ).length;
    const skillsWithErrors = skillsSummary.filter((s) => s.errorCount > 0).length;

    return {
      schemaVersion: SCHEMA_VERSION,
      toolVersion: TOOL_VERSION,
      ruleSetVersion: RULE_SET_VERSION,
      mode: discovery.mode,
      target: discovery.targetLabel,
      discoveryKind: discovery.kind,
      ...(discoveryErrors.length > 0 && { discoveryErrors }),
      completeness,
      outcome,
      summary: {
        ...(overlaps && { conflictPairs: overlaps.counts }),
        skillsTotal: discovery.skills.length,
        skillsParsed,
        skillsWithErrors,
        findingsTotal: findings.length,
        bySeverity,
        needsReviewCount,
        skippedCount: discovery.skipped.length,
        ruleErrorsCount: ruleErrors.length
      },
      skills: skillsSummary,
      findings,
      // Filesystem exceptions can include absolute paths, even on a broken
      // symlink. Keep those details internal to the discovery API.
      skipped: discovery.skipped.map((entry) => {
        if (entry.reason === "unreadable") return { ...entry, detail: "Unable to read entry." };
        if (entry.reason === "broken-symlink") return { ...entry, detail: "Unable to resolve symbolic link." };
        if (entry.reason === "symlink-cycle") return { ...entry, detail: "Skipped a cycle or a previously visited directory." };
        return entry;
      }),
      ruleErrors
    };
  }
}
