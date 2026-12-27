import fs from "node:fs";
import type {
  DiscoveryResult,
  Finding,
  ScanCompleteness,
  ScanOutcome,
  ScanReport,
  SkillSummary,
  SkippedEntry
} from "../model/types.js";
import { computeCollectionBudget } from "../analysis/collectionBudget.js";

export const SNAPSHOT_SCHEMA_VERSION = "0.3.0";

export class InvalidSnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSnapshotError";
  }
}

export interface SnapshotBudgetTotals {
  descriptionUnits: number;
  bodyUnits: number;
  deduplicatedOnDemandUnits: number;
  knownTotalUnits: number;
}

export interface SkillPeelSnapshot {
  snapshotSchemaVersion: string;
  toolVersion: string;
  ruleSetVersion: string;
  target: string;
  mode: "check" | "scan";
  completeness: ScanCompleteness;
  outcome: ScanOutcome;
  enabledRules: string[];
  skills: SkillSummary[];
  findings: Finding[];
  skipped: SkippedEntry[];
  budgetTotals?: SnapshotBudgetTotals;
}

export function createSnapshot(
  report: ScanReport,
  enabledRules: string[],
  discovery?: DiscoveryResult
): SkillPeelSnapshot {
  let budgetTotals: SnapshotBudgetTotals | undefined;
  if (discovery) {
    const budget = computeCollectionBudget(discovery);
    budgetTotals = {
      descriptionUnits: budget.totals.descriptionUnits,
      bodyUnits: budget.totals.bodyUnits,
      deduplicatedOnDemandUnits: budget.totals.deduplicatedOnDemandUnits,
      knownTotalUnits: budget.totals.knownTotalUnits
    };
  }

  return {
    snapshotSchemaVersion: SNAPSHOT_SCHEMA_VERSION,
    toolVersion: report.toolVersion,
    ruleSetVersion: report.ruleSetVersion,
    target: report.target,
    mode: report.mode,
    completeness: report.completeness,
    outcome: report.outcome,
    enabledRules: enabledRules.slice().sort(),
    skills: report.skills,
    findings: report.findings,
    skipped: report.skipped,
    budgetTotals
  };
}

export function parseSnapshot(rawJson: string): SkillPeelSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new InvalidSnapshotError(
      `Corrupted snapshot JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new InvalidSnapshotError("Snapshot root must be a JSON object.");
  }

  const obj = parsed as Record<string, unknown>;
  const requiredStrings = [
    "snapshotSchemaVersion",
    "toolVersion",
    "ruleSetVersion",
    "target",
    "completeness",
    "outcome"
  ];
  for (const key of requiredStrings) {
    if (typeof obj[key] !== "string" || (obj[key] as string).trim() === "") {
      throw new InvalidSnapshotError(
        `Snapshot is missing required string field '${key}'.`
      );
    }
  }
  if (!Array.isArray(obj["enabledRules"])) {
    throw new InvalidSnapshotError("Snapshot is missing 'enabledRules' array.");
  }
  if (!Array.isArray(obj["skills"]) || !Array.isArray(obj["findings"])) {
    throw new InvalidSnapshotError(
      "Snapshot must include 'skills' and 'findings' arrays."
    );
  }

  return parsed as SkillPeelSnapshot;
}

export function readSnapshotFile(filePath: string): SkillPeelSnapshot {
  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    throw new InvalidSnapshotError(
      `Cannot read snapshot '${filePath}': ${err instanceof Error ? err.message : String(err)}`
    );
  }
  return parseSnapshot(content);
}

export function writeSnapshotFile(
  filePath: string,
  snapshot: SkillPeelSnapshot
): void {
  fs.writeFileSync(filePath, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
}
