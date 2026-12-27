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

  const beforeByFp = new Map<string, Finding>();
  for (const f of before.findings) {
    if (f.fingerprint) beforeByFp.set(f.fingerprint, f);
  }
  const afterByFp = new Map<string, Finding>();
  for (const f of after.findings) {
    if (f.fingerprint) afterByFp.set(f.fingerprint, f);
  }

  const added: Finding[] = [];
  const persisting: Finding[] = [];
  const resolved: Finding[] = [];
  const incomparable: IncomparableItem[] = [];

  for (const f of after.findings) {
    if (f.fingerprint && beforeByFp.has(f.fingerprint)) {
      persisting.push(f);
    } else {
      added.push(f);
    }
  }

  for (const f of before.findings) {
    if (f.fingerprint && afterByFp.has(f.fingerprint)) {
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
