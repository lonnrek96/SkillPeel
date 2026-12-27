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
import { compareCodepoint } from "../utils/paths.js";
import { assignStableFingerprints } from "../tracking/fingerprint.js";

export const SCHEMA_VERSION = "0.1.0";
export const TOOL_VERSION = "0.1.0-alpha.0";
export const RULE_SET_VERSION = "0.2.1";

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
    const findings: Finding[] = [];
    const ruleErrors: RuleExecutionError[] = [];

    const orderedRules = this.listRules();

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
    const fingerprintedFindings = assignStableFingerprints(findings);
    findings.length = 0;
    findings.push(...fingerprintedFindings);
    ruleErrors.sort(
      (a, b) =>
        compareCodepoint(a.ruleId, b.ruleId) ||
        compareCodepoint(a.skillId ?? "", b.skillId ?? "") ||
        compareCodepoint(a.message, b.message)
    );

    const hasDiscoveryFailure = discovery.errors.length > 0;
    const hasUnreadableSkip = discovery.skipped.some(
      (s) => s.reason === "unreadable"
    );
    const hasUnreadableSkill = discovery.skills.some(
      (s) => s.parseStatus === "unreadable"
    );

    let completeness: ScanCompleteness = "complete";
    if (hasDiscoveryFailure) {
      completeness = "failed";
    } else if (
      ruleErrors.length > 0 ||
      hasUnreadableSkip ||
      hasUnreadableSkill
    ) {
      completeness = "incomplete";
    }

    const bySeverity: Record<Severity, number> = {
      P0: 0,
      P1: 0,
      P2: 0,
      P3: 0
    };
    let needsReviewCount = 0;
    let hasBlockingDefect = false;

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
      if (
        (f.severity === "P0" || f.severity === "P1") &&
        (f.confidence === "confirmed" || f.confidence === "likely")
      ) {
        hasBlockingDefect = true;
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
    }

    const skillsSummary: SkillSummary[] = discovery.skills.map((skill) => {
      const skillFindings = findings.filter((f) => f.skillId === skill.id);
      const skillErrors = skillFindings.filter(
        (f) =>
          (f.severity === "P0" || f.severity === "P1") &&
          (f.confidence === "confirmed" || f.confidence === "likely")
      );
      const nameVal = skill.frontmatter.data?.["name"];
      return {
        id: skill.id,
        ...(skill.reference && { reference: skill.reference }),
        ...(skill.plugin && { plugin: { name: skill.plugin.name, manifest: skill.plugin.manifest } }),
        name: typeof nameVal === "string" ? nameVal : null,
        entryFile: skill.entryFile,
        platform: skill.platform,
        parseStatus: skill.parseStatus,
        resourceCount: skill.resources.length,
        findingCount: skillFindings.length,
        errorCount: skillErrors.length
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
      completeness,
      outcome,
      summary: {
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
      skipped: discovery.skipped,
      ruleErrors
    };
  }
}
