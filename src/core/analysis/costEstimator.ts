import fs from "node:fs";
import type { SkillRecord, SkillResource } from "../model/types.js";
import type { SkillReferenceGraph } from "../graph/referenceGraph.js";
import { compareCodepoint } from "../utils/paths.js";

export const COST_ESTIMATION_METHOD =
  "Counts each CJK Unified Ideograph (U+4E00-U+9FFF) or contiguous ASCII alphanumeric token as 1 unit (including raw Markdown links); approximate heuristic, not exact model tokens or billing.";

const UNIT_RE = /[A-Za-z0-9]+|[\u4e00-\u9fff]/g;

export function countCostUnits(text: string): number {
  const matches = text.match(UNIT_RE);
  return matches ? matches.length : 0;
}

export interface OnDemandResourceCost {
  relativePath: string;
  skillRelativePath: string;
  units: number;
  referenceCount: number;
}

export interface SkillCostBreakdown {
  skillId: string;
  method: string;
  isApproximate: true;
  descriptionUnits: number;
  bodyUnits: number;
  onDemandUnits: number;
  knownTotalUnits: number;
  onDemandResources: OnDemandResourceCost[];
  excludedResources: string[];
  hasUnknownDynamicCost: boolean;
  dynamicReferences: string[];
}

export function estimateSkillCost(
  skill: SkillRecord,
  graph: SkillReferenceGraph,
  readOverride?: (res: SkillResource) => string | null
): SkillCostBreakdown {
  const descRaw = skill.frontmatter.data?.["description"];
  const descriptionText = typeof descRaw === "string" ? descRaw : "";
  const descriptionUnits = countCostUnits(descriptionText);
  const bodyUnits = countCostUnits(skill.body.text);

  // Deduplicate referenced targets so repeated links (e.g. docs/a.md and ./docs/a.md) count once
  const refCountsByScanPath = new Map<string, number>();
  for (const edge of graph.edges) {
    refCountsByScanPath.set(
      edge.toFile,
      (refCountsByScanPath.get(edge.toFile) ?? 0) + 1
    );
  }

  const onDemandResources: OnDemandResourceCost[] = [];
  const excludedResources: string[] = [];
  let onDemandUnits = 0;

  for (const res of skill.resources) {
    if (!graph.reachableSkillPaths.has(res.skillRelativePath)) {
      excludedResources.push(res.relativePath);
      continue;
    }

    let content: string | null = null;
    if (readOverride) {
      content = readOverride(res);
    } else if (res.readable) {
      try {
        content = fs.readFileSync(res.absolutePath, "utf8");
      } catch {
        content = null;
      }
    }

    const units = content !== null ? countCostUnits(content) : 0;
    onDemandUnits += units;
    onDemandResources.push({
      relativePath: res.relativePath,
      skillRelativePath: res.skillRelativePath,
      units,
      referenceCount: refCountsByScanPath.get(res.relativePath) ?? 1
    });
  }

  onDemandResources.sort((a, b) =>
    compareCodepoint(a.relativePath, b.relativePath)
  );
  excludedResources.sort(compareCodepoint);

  const dynamicReferences = graph.dynamic.map((d) => d.rawTarget);

  return {
    skillId: skill.id,
    method: COST_ESTIMATION_METHOD,
    isApproximate: true,
    descriptionUnits,
    bodyUnits,
    onDemandUnits,
    knownTotalUnits: descriptionUnits + bodyUnits + onDemandUnits,
    onDemandResources,
    excludedResources,
    hasUnknownDynamicCost: dynamicReferences.length > 0,
    dynamicReferences
  };
}
