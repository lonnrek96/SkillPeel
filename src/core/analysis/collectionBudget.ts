import type { DiscoveryResult } from "../model/types.js";
import {
  COST_ESTIMATION_METHOD,
  estimateSkillCost,
  type SkillCostBreakdown
} from "./costEstimator.js";
import { getOrBuildSkillGraph } from "../../rules/integrity/integrityRules.js";

export interface CollectionBudgetReport {
  target: string;
  method: string;
  isApproximate: true;
  totals: {
    skillsTotal: number;
    descriptionUnits: number;
    bodyUnits: number;
    deduplicatedOnDemandUnits: number;
    knownTotalUnits: number;
    skillsWithDynamicCost: number;
  };
  skills: SkillCostBreakdown[];
}

/**
 * Compute collection-wide context budget where shared on-demand resources are counted ONCE (SP-24 / SP-25).
 */
export function computeCollectionBudget(
  discovery: DiscoveryResult
): CollectionBudgetReport {
  const skills: SkillCostBreakdown[] = [];
  const countedOnDemandPaths = new Map<string, number>();

  let descriptionUnits = 0;
  let bodyUnits = 0;
  let skillsWithDynamicCost = 0;

  for (const skill of discovery.skills) {
    const graph = getOrBuildSkillGraph(skill);
    const breakdown = estimateSkillCost(skill, graph);
    skills.push(breakdown);
    descriptionUnits += breakdown.descriptionUnits;
    bodyUnits += breakdown.bodyUnits;
    if (breakdown.hasUnknownDynamicCost) {
      skillsWithDynamicCost += 1;
    }
    for (const res of breakdown.onDemandResources) {
      if (!countedOnDemandPaths.has(res.relativePath)) {
        countedOnDemandPaths.set(res.relativePath, res.units);
      }
    }
  }

  let deduplicatedOnDemandUnits = 0;
  for (const u of countedOnDemandPaths.values()) {
    deduplicatedOnDemandUnits += u;
  }

  return {
    target: discovery.targetLabel,
    method: COST_ESTIMATION_METHOD,
    isApproximate: true,
    totals: {
      skillsTotal: skills.length,
      descriptionUnits,
      bodyUnits,
      deduplicatedOnDemandUnits,
      knownTotalUnits: descriptionUnits + bodyUnits + deduplicatedOnDemandUnits,
      skillsWithDynamicCost
    },
    skills
  };
}
