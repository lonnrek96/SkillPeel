import type { SkillRuleDefinition } from "../../core/engine/ruleEngine.js";
import type { EvidenceItem, Finding } from "../../core/model/types.js";
import { analyzeSkillCliDrift } from "../../core/analysis/cliDrift.js";

export const driftUnknownOptionRule: SkillRuleDefinition = {
  id: "DRIFT001",
  category: "drift",
  standard: "skillpeel",
  scope: "skill",
  defaultSeverity: "P1",
  summary:
    "Documentation uses a CLI option not declared by the skill's statically parsed CLI script.",
  run({ skill, config }) {
    if (!skill.entryFile || skill.parseStatus === "unreadable") {
      return [];
    }
    const analysis = analyzeSkillCliDrift(skill);
    return analysis.confirmedUnknown.map((item): Finding => {
      const evidence: EvidenceItem[] = [
        {
          location: item.usage.location,
          label: `documented option '${item.usage.flag}'`
        }
      ];
      if (item.renameHint) {
        evidence.push({
          location: item.renameHint.location,
          label: `rename note '${item.renameHint.oldFlag}' -> '${item.renameHint.newFlag}'`
        });
        const newDecl = item.spec.declaredOptions.get(item.renameHint.newFlag);
        if (newDecl) {
          evidence.push({
            location: newDecl.location,
            label: `declared option '${item.renameHint.newFlag}'`
          });
        }
      }
      if (item.spec.parseCallLocations[0]) {
        evidence.push({
          location: item.spec.parseCallLocations[0],
          label: `CLI parser call in '${item.spec.file}'`
        });
      }

      const message = item.renameHint
        ? `Option '${item.usage.flag}' is not declared in '${item.spec.file}'; replaced by '${item.renameHint.newFlag}'.`
        : `Unknown option '${item.usage.flag}' is not declared in '${item.spec.file}'.`;

      return {
        ruleId: "DRIFT001",
        category: "drift",
        standard: "skillpeel",
        severity: config.severity,
        confidence: "confirmed",
        status: "error",
        skillId: skill.id,
        message,
        location: item.usage.location,
        evidence,
        suggestion: item.renameHint
          ? `Update '${item.usage.flag}' to '${item.renameHint.newFlag}' in '${item.usage.location.file}'.`
          : `Verify declared options in '${item.spec.file}' and update the documentation example.`,
        meta: {
          flag: item.usage.flag,
          scriptFile: item.spec.file,
          language: item.spec.language,
          renamedTo: item.renameHint?.newFlag ?? null
        }
      };
    });
  }
};

export const driftDynamicDelegationRule: SkillRuleDefinition = {
  id: "DRIFT003",
  category: "drift",
  standard: "skillpeel",
  scope: "skill",
  defaultSeverity: "P3",
  summary:
    "CLI script dynamically delegates unknown arguments; documented option cannot be statically verified.",
  run({ skill, config }) {
    if (!skill.entryFile || skill.parseStatus === "unreadable") {
      return [];
    }
    const analysis = analyzeSkillCliDrift(skill);
    return analysis.unverifiableDynamic.map((item): Finding => ({
      ruleId: "DRIFT003",
      category: "drift",
      standard: "skillpeel",
      severity: config.severity,
      confidence: "unknown",
      status: "unknown",
      skillId: skill.id,
      message: `Option '${item.usage.flag}' cannot be statically verified because '${item.spec.file}' delegates unknown arguments.`,
      location: item.usage.location,
      evidence: [
        {
          location: item.usage.location,
          label: `documented option '${item.usage.flag}'`
        },
        ...item.spec.delegationEvidence.map((loc) => ({
          location: loc,
          label: "dynamic argument delegation"
        }))
      ],
      meta: {
        flag: item.usage.flag,
        scriptFile: item.spec.file,
        language: item.spec.language
      }
    }));
  }
};

export const driftRules: SkillRuleDefinition[] = [
  driftUnknownOptionRule,
  driftDynamicDelegationRule
];
