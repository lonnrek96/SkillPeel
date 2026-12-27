import type { Finding } from "../model/types.js";
import {
  SNAPSHOT_SCHEMA_VERSION,
  type SkillPeelSnapshot
} from "./snapshot.js";

export interface IncomparableItem {
  finding: Finding;
  reason: "rule-disabled" | "scope-removed" | "incomplete-snapshot";
}

export interface SnapshotCostDelta {
  comparable: boolean;
  descriptionDelta: number;
  bodyDelta: number;
  onDemandDelta: number;
  totalDelta: number;
}

export interface SnapshotDiff {
  comparable: boolean;
  incompatibilityReasons: string[];
  added: Finding[];
  resolved: Finding[];
  persisting: Finding[];
  incomparable: IncomparableItem[];
  costDelta: SnapshotCostDelta;
}

export interface BaselineEvaluation {
  status: "ok" | "incomplete-baseline" | "incompatible-baseline";
  reasons: string[];
  newFindings: Finding[];
  existingFindings: Finding[];
  resolvedFindings: Finding[];
  newBlockingCount: number;
}

function majorMinor(version: string): string {
  const parts = version.split(".");
  return `${parts[0] ?? "0"}.${parts[1] ?? "0"}`;
}

// CONFLICT001 and CONFLICT003 include the inferred scope label in their
// display text. A more precise label alone must not resolve an old duplicate
// and introduce it again. Keep the relation, both entries and declared names
// in the identity so a reclassification, rename or different pair still counts.
function findingKeyFor(snapshot: SkillPeelSnapshot) {
  const names = new Map(snapshot.skills.map(skill => [skill.id, skill.name]));
  return (finding: Finding): string | undefined => {
    const { ruleId, fingerprint, meta } = finding;
    if (!fingerprint || (ruleId !== "CONFLICT001" && ruleId !== "CONFLICT003")) return fingerprint;
    const left = meta?.["sourceSkill"];
    const right = meta?.["targetSkill"];
    if (typeof left !== "string" || typeof right !== "string" || !names.has(left) || !names.has(right)) {
      return fingerprint;
    }
    return JSON.stringify([ruleId, left, names.get(left), right, names.get(right)]);
  };
}

/**
 * Compare two snapshots (SP-29):
 * - Separates added, resolved, persisting, and incomparable findings.
 * - Disabled rules or narrowed scopes are classified as incomparable, NEVER resolved.
 */
export function diffSnapshots(
  before: SkillPeelSnapshot,
  after: SkillPeelSnapshot
): SnapshotDiff {
  const incompatibilityReasons: string[] = [];
  if (majorMinor(before.snapshotSchemaVersion) !== majorMinor(after.snapshotSchemaVersion)) {
    incompatibilityReasons.push(
      `Snapshot schema mismatch: ${before.snapshotSchemaVersion} vs ${after.snapshotSchemaVersion}`
    );
  }
  if (before.completeness !== "complete") {
    incompatibilityReasons.push(
      `Baseline snapshot is not complete (completeness=${before.completeness}).`
    );
  }
  if (after.completeness !== "complete") {
    incompatibilityReasons.push(
      `Current snapshot is not complete (completeness=${after.completeness}).`
    );
  }

  const afterEnabled = new Set(after.enabledRules);
  const afterSkillIds = new Set(after.skills.map((s) => s.id));

  const beforeKey = findingKeyFor(before);
  const afterKey = findingKeyFor(after);
  const beforeKeys = new Set(before.findings.map(beforeKey));
  const afterKeys = new Set(after.findings.map(afterKey));

  const added: Finding[] = [];
  const persisting: Finding[] = [];
  const resolved: Finding[] = [];
  const incomparable: IncomparableItem[] = [];

  for (const f of after.findings) {
    if (f.fingerprint && beforeKeys.has(afterKey(f))) {
      persisting.push(f);
    } else {
      added.push(f);
    }
  }

  for (const f of before.findings) {
    if (f.fingerprint && afterKeys.has(beforeKey(f))) {
      continue;
    }
    if (!afterEnabled.has(f.ruleId)) {
      incomparable.push({ finding: f, reason: "rule-disabled" });
    } else if (f.skillId && !afterSkillIds.has(f.skillId)) {
      incomparable.push({ finding: f, reason: "scope-removed" });
    } else if (incompatibilityReasons.length > 0) {
      incomparable.push({ finding: f, reason: "incomplete-snapshot" });
    } else {
      resolved.push(f);
    }
  }

  const comparableBudget =
    incompatibilityReasons.length === 0 &&
    before.budgetTotals !== undefined &&
    after.budgetTotals !== undefined &&
    before.skills.length === after.skills.length &&
    before.skills.every((s) => afterSkillIds.has(s.id));

  const costDelta: SnapshotCostDelta = comparableBudget
    ? {
        comparable: true,
        descriptionDelta:
          after.budgetTotals!.descriptionUnits -
          before.budgetTotals!.descriptionUnits,
        bodyDelta:
          after.budgetTotals!.bodyUnits - before.budgetTotals!.bodyUnits,
        onDemandDelta:
          after.budgetTotals!.deduplicatedOnDemandUnits -
          before.budgetTotals!.deduplicatedOnDemandUnits,
        totalDelta:
          after.budgetTotals!.knownTotalUnits -
          before.budgetTotals!.knownTotalUnits
      }
    : {
        comparable: false,
        descriptionDelta: 0,
        bodyDelta: 0,
        onDemandDelta: 0,
        totalDelta: 0
      };

  return {
    comparable: incompatibilityReasons.length === 0,
    incompatibilityReasons,
    added,
    resolved,
    persisting,
    incomparable,
    costDelta
  };
}

/**
 * Evaluate current snapshot against a baseline snapshot (SP-28 & SP-33).
 * Never silently passes if baseline is incomplete or incompatible.
 */
export function evaluateAgainstBaseline(
  baseline: SkillPeelSnapshot,
  current: SkillPeelSnapshot
): BaselineEvaluation {
  const reasons: string[] = [];
  if (majorMinor(baseline.snapshotSchemaVersion) !== majorMinor(SNAPSHOT_SCHEMA_VERSION)) {
    reasons.push(
      `Incompatible baseline schema version '${baseline.snapshotSchemaVersion}' (expected ${SNAPSHOT_SCHEMA_VERSION}).`
    );
    return {
      status: "incompatible-baseline",
      reasons,
      newFindings: current.findings,
      existingFindings: [],
      resolvedFindings: [],
      newBlockingCount: current.findings.filter(
        (f) => f.severity === "P0" || f.severity === "P1"
      ).length
    };
  }
  if (baseline.completeness !== "complete") {
    reasons.push(
      `Baseline snapshot was incomplete (completeness=${baseline.completeness}) and cannot suppress findings.`
    );
    return {
      status: "incomplete-baseline",
      reasons,
      newFindings: current.findings,
      existingFindings: [],
      resolvedFindings: [],
      newBlockingCount: current.findings.filter(
        (f) => f.severity === "P0" || f.severity === "P1"
      ).length
    };
  }

  const diff = diffSnapshots(baseline, current);
  const newBlockingCount = diff.added.filter(
    (f) =>
      (f.severity === "P0" || f.severity === "P1") &&
      (f.confidence === "confirmed" || f.confidence === "likely")
  ).length;

  return {
    status: "ok",
    reasons: [],
    newFindings: diff.added,
    existingFindings: diff.persisting,
    resolvedFindings: diff.resolved,
    newBlockingCount
  };
}
