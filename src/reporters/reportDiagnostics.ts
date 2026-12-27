import type { ScanReport, SkipReason } from "../core/model/types.js";

interface ReportDiagnostic {
  code: string;
  message: string;
  level: "error" | "warning" | "note";
  path?: string;
  ruleId?: string;
}

const discoveryMessages = new Map<string, string>([
  ["missing-target", "The scan target could not be found."],
  ["unreadable-target", "The scan target could not be read."],
  ["invalid-target", "Expected a skill directory or a SKILL.md file."],
  ["invalid-plugin-root", "The specified plugin root could not be used."],
  ["no-skills", "No SKILL.md files found. This scan requires at least one skill."]
]);

const skipMessages: Record<SkipReason, string> = {
  "symlink-outside-root": "Skipped a symbolic link outside the scan root.",
  "symlink-cycle": "Skipped a symbolic link or directory that was already visited.",
  "broken-symlink": "Skipped a broken symbolic link.",
  unreadable: "Skipped an unreadable file or directory.",
  "unsupported-format": "Skipped an unsupported format.",
  ignored: "Skipped an ignored file or directory."
};

export function relativeReportPath(value: string | null | undefined): string | undefined {
  if (!value || /^[a-z][a-z\d+.-]*:|^[/\\]/i.test(value)) return undefined;
  if (/[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(value) || value.split(/[/\\]/).includes("..")) {
    return undefined;
  }
  return value;
}

export function getReportDiagnostics(report: ScanReport) {
  const executionSuccessful = report.completeness === "complete";
  const outcome = report.completeness === "failed" ? "error"
    : report.completeness === "incomplete" ? "incomplete"
    : report.discoveryKind === "empty" && report.outcome === "pass" ? "empty"
    : report.outcome;
  const issueLevel = executionSuccessful ? "warning" : "error";
  const diagnostics: ReportDiagnostic[] = [];

  // Reports saved before discoveryErrors exposed only the target's error category.
  const discoveryErrors = report.discoveryErrors ?? [];
  const targetFailure = report.discoveryKind === "missing-target" || report.discoveryKind === "unreadable-target";
  const discoveryIssues = discoveryErrors.length === 0 && targetFailure
    ? [{ code: report.discoveryKind, path: "." }]
    : discoveryErrors;
  for (const { code, path } of discoveryIssues) {
    const message = discoveryMessages.get(code);
    diagnostics.push({
      code: message ? code : "discovery-error",
      message: message ?? "The scanner could not finish discovering skills.",
      level: issueLevel,
      path: relativeReportPath(path)
    });
  }

  // Details from older reports can contain raw exceptions and absolute paths.
  for (const { reason, path } of report.skipped) {
    const knownReason = Object.hasOwn(skipMessages, reason);
    diagnostics.push({
      code: knownReason ? `skipped-${reason}` : "skipped-entry",
      message: knownReason ? skipMessages[reason] : "Skipped a file or directory.",
      level: reason === "unreadable" ? issueLevel : "note",
      path: relativeReportPath(path)
    });
  }

  for (const skill of report.skills) {
    if (skill.parseStatus === "unreadable") {
      diagnostics.push({
        code: "unreadable-entry",
        message: "The skill entry could not be read.",
        level: issueLevel,
        path: relativeReportPath(skill.entryFile) ?? relativeReportPath(skill.id)
      });
    }
  }

  for (const { ruleId, skillId } of report.ruleErrors) {
    diagnostics.push({
      code: "rule-error",
      message: "A rule could not finish running.",
      level: issueLevel,
      path: relativeReportPath(skillId),
      ruleId: /[/\\]/.test(ruleId) ? undefined : relativeReportPath(ruleId)
    });
  }

  if (executionSuccessful && report.discoveryKind === "empty") {
    diagnostics.push({ code: "no-skills", message: "No SKILL.md files found.", level: "note", path: "." });
  } else if (outcome === "incomplete" && !report.skills.some((skill) =>
    skill.entryFile !== null && skill.parseStatus !== "unreadable" && skill.parseStatus !== "missing-entry"
  )) {
    diagnostics.push({
      code: "no-readable-entries",
      message: "No readable skill entries were inspected.",
      level: "error"
    });
  }

  if (!executionSuccessful && !diagnostics.some(({ level }) => level === "error")) {
    diagnostics.push({
      code: outcome === "error" ? "scan-failed" : "scan-incomplete",
      message: outcome === "error" ? "The scan failed." : "The scan did not finish inspecting the target.",
      level: "error"
    });
  }

  return { executionSuccessful, outcome, diagnostics };
}
