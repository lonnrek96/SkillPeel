import type { SkillRuleDefinition } from "../../core/engine/ruleEngine.js";
import type { Finding } from "../../core/model/types.js";
import {
  COST_ESTIMATION_METHOD,
  estimateSkillCost
} from "../../core/analysis/costEstimator.js";
import { getOrBuildSkillGraph } from "../integrity/integrityRules.js";

const DEFAULT_MAX_DESCRIPTION_UNITS = 180;
const DEFAULT_MAX_BODY_UNITS = 1500;
const DEFAULT_MAX_ON_DEMAND_UNITS = 6000;

export const costBudgetRule: SkillRuleDefinition = {
  id: "COST001",
  category: "efficiency",
  standard: "skillpeel",
  scope: "skill",
  defaultSeverity: "P2",
  summary:
    "Estimated skill context cost exceeds configured layer budget (description, body, or on-demand).",
  run({ skill, config }) {
    if (!skill.entryFile || skill.parseStatus === "unreadable") {
      return [];
    }

    const graph = getOrBuildSkillGraph(skill);
    const breakdown = estimateSkillCost(skill, graph);

    const maxDesc =
      typeof config.options["maxDescriptionUnits"] === "number"
        ? config.options["maxDescriptionUnits"]
        : DEFAULT_MAX_DESCRIPTION_UNITS;
    const maxBody =
      typeof config.options["maxBodyUnits"] === "number"
        ? config.options["maxBodyUnits"]
        : DEFAULT_MAX_BODY_UNITS;
    const maxOnDemand =
      typeof config.options["maxOnDemandUnits"] === "number"
        ? config.options["maxOnDemandUnits"]
        : DEFAULT_MAX_ON_DEMAND_UNITS;

    const findings: Finding[] = [];

    if (breakdown.descriptionUnits > maxDesc) {
      const loc = skill.frontmatter.fields["description"]?.location ?? {
        file: skill.entryFile,
        line: 1,
        column: 1
      };
      findings.push({
        ruleId: "COST001",
        category: "efficiency",
        standard: "skillpeel",
        severity: config.severity,
        confidence: "likely",
        status: "warning",
        skillId: skill.id,
        message: `Description estimated cost (${breakdown.descriptionUnits} units) exceeds budget (${maxDesc} units).`,
        location: loc,
        evidence: [{ location: loc, label: "description layer estimate" }],
        suggestion:
          "Tighten the frontmatter description so always-loaded discovery context stays compact.",
        meta: {
          layer: "description",
          units: breakdown.descriptionUnits,
          budget: maxDesc,
          method: COST_ESTIMATION_METHOD,
          hasUnknownDynamicCost: breakdown.hasUnknownDynamicCost
        }
      });
    }

    if (breakdown.bodyUnits > maxBody) {
      const loc = {
        file: skill.entryFile,
        line: skill.body.startLine,
        column: 1
      };
      findings.push({
        ruleId: "COST001",
        category: "efficiency",
        standard: "skillpeel",
        severity: config.severity,
        confidence: "likely",
        status: "warning",
        skillId: skill.id,
        message: `SKILL.md body estimated cost (${breakdown.bodyUnits} units) exceeds budget (${maxBody} units).`,
        location: loc,
        evidence: [{ location: loc, label: "body layer estimate" }],
        suggestion:
          "Move detailed reference tables or long examples into linked on-demand reference files.",
        meta: {
          layer: "body",
          units: breakdown.bodyUnits,
          budget: maxBody,
          method: COST_ESTIMATION_METHOD,
          hasUnknownDynamicCost: breakdown.hasUnknownDynamicCost
        }
      });
    }

    if (breakdown.onDemandUnits > maxOnDemand) {
      const loc = {
        file: skill.entryFile,
        line: skill.body.startLine,
        column: 1
      };
      findings.push({
        ruleId: "COST001",
        category: "efficiency",
        standard: "skillpeel",
        severity: config.severity,
        confidence: "likely",
        status: "warning",
        skillId: skill.id,
        message: `On-demand linked resources estimated cost (${breakdown.onDemandUnits} units across ${breakdown.onDemandResources.length} deduplicated file(s)) exceeds budget (${maxOnDemand} units).`,
        location: loc,
        evidence: breakdown.onDemandResources.slice(0, 5).map((r) => ({
          location: { file: r.relativePath, line: 1, column: 1 },
          label: `${r.units} units`
        })),
        suggestion:
          "Split or trim large linked reference files so agents only load what is needed.",
        meta: {
          layer: "on-demand",
          units: breakdown.onDemandUnits,
          budget: maxOnDemand,
          method: COST_ESTIMATION_METHOD,
          deduplicatedCount: breakdown.onDemandResources.length,
          hasUnknownDynamicCost: breakdown.hasUnknownDynamicCost
        }
      });
    }

    return findings;
  }
};

export const efficiencyRules: SkillRuleDefinition[] = [costBudgetRule];
