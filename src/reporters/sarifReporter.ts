import type { Finding, ScanReport, Severity } from "../core/model/types.js";
import { getRuleDocumentation } from "../core/rules/ruleCatalog.js";
import { getReportDiagnostics, relativeReportPath } from "./reportDiagnostics.js";

export const SARIF_VERSION = "2.1.0";
export const SARIF_SCHEMA =
  "https://json.schemastore.org/sarif-2.1.0.json";

function severityToSarifLevel(sev: Severity): "error" | "warning" | "note" {
  if (sev === "P0" || sev === "P1") return "error";
  if (sev === "P2") return "warning";
  return "note";
}

function toArtifactUri(path: string): string {
  return path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

interface SarifInvocation {
  executionSuccessful: boolean;
  toolExecutionNotifications?: Array<{
    descriptor: { id: string };
    level: "error" | "warning" | "note";
    message: { text: string };
    locations?: Array<{ physicalLocation: { artifactLocation: { uri: string } } }>;
    properties?: { ruleId: string };
  }>;
  properties: {
    completeness: ScanReport["completeness"];
    outcome: ScanReport["outcome"];
    discoveryKind: ScanReport["discoveryKind"];
    conflictPairs?: ScanReport["summary"]["conflictPairs"];
  };
}

export interface SarifLog {
  $schema: string;
  version: string;
  runs: Array<{
    invocations?: SarifInvocation[];
    tool: {
      driver: {
        name: string;
        version: string;
        rules: Array<{
          id: string;
          shortDescription: { text: string };
          defaultConfiguration: { level: "error" | "warning" | "note" };
        }>;
      };
    };
    results: Array<{
      ruleId: string;
      level: "error" | "warning" | "note";
      message: { text: string };
      locations: Array<{
        physicalLocation: {
          artifactLocation: { uri: string };
          region?: { startLine: number; startColumn?: number };
        };
      }>;
      partialFingerprints?: Record<string, string>;
    }>;
  }>;
}

/**
 * Convert ScanReport to SARIF 2.1.0 format with relative paths, locations, and stable fingerprints (SP-32).
 */
export function toSarifLog(report: ScanReport): SarifLog {
  const { executionSuccessful, outcome, diagnostics } = getReportDiagnostics(report);
  const toolExecutionNotifications = diagnostics.map(({ code, level, message, path, ruleId }) => ({
    descriptor: { id: code },
    level,
    message: { text: message },
    ...(path ? { locations: [{ physicalLocation: { artifactLocation: { uri: toArtifactUri(path) } } }] } : {}),
    ...(ruleId ? { properties: { ruleId } } : {})
  }));
  const invocation: SarifInvocation = {
    executionSuccessful,
    ...(toolExecutionNotifications.length > 0 ? { toolExecutionNotifications } : {}),
    properties: {
      completeness: report.completeness,
      outcome,
      discoveryKind: report.discoveryKind,
      ...(report.summary.conflictPairs ? { conflictPairs: report.summary.conflictPairs } : {})
    }
  };
  const uniqueRuleIds = Array.from(
    new Set(report.findings.map((f) => f.ruleId))
  ).sort();

  const rules = uniqueRuleIds.map((id) => {
    const doc = getRuleDocumentation(id);
    return {
      id,
      shortDescription: { text: doc?.summary ?? id },
      defaultConfiguration: {
        level: severityToSarifLevel(doc?.defaultSeverity ?? "P2")
      }
    };
  });

  const results = report.findings.map((f: Finding) => {
    const file = relativeReportPath(f.location?.file);
    const uri = toArtifactUri(file ?? relativeReportPath(f.skillId) ?? relativeReportPath(report.target) ?? ".");
    const region = file && f.location
      ? {
          startLine: f.location.line,
          ...(f.location.column ? { startColumn: f.location.column } : {})
        }
      : undefined;

    return {
      ruleId: f.ruleId,
      level: severityToSarifLevel(f.severity),
      message: { text: f.message },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri },
            ...(region ? { region } : {})
          }
        }
      ],
      ...(f.fingerprint
        ? { partialFingerprints: { primaryLocationLineHash: f.fingerprint } }
        : {})
    };
  });

  return {
    $schema: SARIF_SCHEMA,
    version: SARIF_VERSION,
    runs: [
      {
        tool: {
          driver: {
            name: "SkillPeel",
            version: report.toolVersion,
            rules
          }
        },
        invocations: [invocation],
        results
      }
    ]
  };
}

export function formatSarifReport(report: ScanReport): string {
  return JSON.stringify(toSarifLog(report), null, 2) + "\n";
}

export function validateSarifLog(log: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!log || typeof log !== "object") {
    return { valid: false, errors: ["SARIF log must be an object"] };
  }
  const obj = log as Record<string, unknown>;
  if (obj["version"] !== "2.1.0") {
    errors.push("SARIF version must be '2.1.0'");
  }
  if (!Array.isArray(obj["runs"]) || obj["runs"].length === 0) {
    errors.push("SARIF runs must be a non-empty array");
  } else {
    const run0 = obj["runs"][0] as Record<string, unknown>;
    if (!run0 || typeof run0 !== "object") {
      errors.push("SARIF runs[0] must be an object");
    } else {
      if (!Array.isArray(run0["results"])) {
        errors.push("SARIF runs[0].results must be an array");
      } else {
        for (let i = 0; i < (run0["results"] as unknown[]).length; i += 1) {
          const r = (run0["results"] as Record<string, unknown>[])[i];
          if (!r?.["ruleId"] || !r?.["level"] || !r?.["message"]) {
            errors.push(`SARIF result[${i}] missing ruleId/level/message`);
          }
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}
