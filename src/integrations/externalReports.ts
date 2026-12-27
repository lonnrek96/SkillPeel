import fs from "node:fs";

export type ExternalReportStatus =
  | "verified-pass"
  | "verified-fail"
  | "missing"
  | "invalid"
  | "target-mismatch"
  | "unverified";

export interface ImportedExternalReport {
  tool: string | null;
  version: string | null;
  targetId: string | null;
  status: ExternalReportStatus;
  findingsCount: number;
  detail: string;
}

/**
 * SP-47: Import external security/quality reports (e.g. Skill Inspector, SkillEvaluator).
 * Missing reports, invalid JSON, or mismatched target IDs NEVER produce 'verified-pass'.
 */
export function importExternalReport(
  reportPath: string,
  expectedTargetId: string
): ImportedExternalReport {
  if (!fs.existsSync(reportPath)) {
    return {
      tool: null,
      version: null,
      targetId: null,
      status: "missing",
      findingsCount: 0,
      detail: `External report file '${reportPath}' was not found; security/quality status remains unverified.`
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  } catch (err) {
    return {
      tool: null,
      version: null,
      targetId: null,
      status: "invalid",
      findingsCount: 0,
      detail: `Malformed external report JSON: ${err instanceof Error ? err.message : String(err)}`
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      tool: null,
      version: null,
      targetId: null,
      status: "invalid",
      findingsCount: 0,
      detail: "External report must be a JSON object."
    };
  }

  const obj = parsed as Record<string, unknown>;
  const tool = typeof obj["tool"] === "string" ? obj["tool"] : null;
  const version = typeof obj["version"] === "string" ? obj["version"] : null;
  const targetId = typeof obj["target"] === "string" ? obj["target"] : null;
  const rawStatus = typeof obj["status"] === "string" ? obj["status"] : null;
  const findingsCount =
    typeof obj["findingsCount"] === "number" ? obj["findingsCount"] : 0;

  if (!tool || !version || !targetId || !rawStatus) {
    return {
      tool,
      version,
      targetId,
      status: "invalid",
      findingsCount,
      detail: "External report is missing required fields (tool, version, target, status)."
    };
  }

  if (targetId !== expectedTargetId) {
    return {
      tool,
      version,
      targetId,
      status: "target-mismatch",
      findingsCount,
      detail: `External report target '${targetId}' does not match inspected target '${expectedTargetId}'.`
    };
  }

  if (rawStatus === "pass") {
    return {
      tool,
      version,
      targetId,
      status: "verified-pass",
      findingsCount,
      detail: `Verified pass by ${tool}@${version} for '${targetId}'.`
    };
  }
  if (rawStatus === "fail") {
    return {
      tool,
      version,
      targetId,
      status: "verified-fail",
      findingsCount,
      detail: `Reported ${findingsCount} issue(s) by ${tool}@${version} for '${targetId}'.`
    };
  }

  return {
    tool,
    version,
    targetId,
    status: "unverified",
    findingsCount,
    detail: `External report status '${rawStatus}' does not establish verified pass.`
  };
}
