import type { Finding, ScanOutcome, ScanReport } from "../core/model/types.js";

export type ReportLocale = "en" | "zh-TW";

interface LocaleLabels {
  skillsInspected: (n: number) => string;
  findingsCount: (n: number) => string;
  itemsNeedReview: (n: number) => string;
  noSkillsFound: (target: string) => string;
  conflictPairs: (same: number, cross: number) => string;
  discoveryErrorsHeader: string;
  skillsHeader: string;
  findingsHeader: string;
  skippedHeader: string;
  ruleErrorsHeader: string;
  resultLabel: string;
  statusOk: string;
  statusUnreadable: string;
  statusErrors: (n: number) => string;
  statusNotes: (n: number) => string;
  outcomes: Record<ScanOutcome, string>;
}

const LOCALES: Record<ReportLocale, LocaleLabels> = {
  en: {
    skillsInspected: (n) => `${n} ${n === 1 ? "skill" : "skills"} inspected`,
    findingsCount: (n) => `${n} ${n === 1 ? "finding" : "findings"}`,
    itemsNeedReview: (n) => `${n} ${n === 1 ? "item" : "items"} need review`,
    noSkillsFound: (target) => `No SKILL.md files found under '${target}'.`,
    conflictPairs: (same, cross) => `Conflict pairs: ${same} same scope, ${cross} across scopes`,
    discoveryErrorsHeader: "Discovery errors:",
    skillsHeader: "Skills:",
    findingsHeader: "Findings:",
    skippedHeader: "Skipped:",
    ruleErrorsHeader: "Rule errors:",
    resultLabel: "Result",
    statusOk: "OK",
    statusUnreadable: "UNREADABLE",
    statusErrors: (n) => `${n} error(s)`,
    statusNotes: (n) => `${n} note(s)`,
    outcomes: {
      pass: "PASS",
      empty: "NO SKILLS",
      "needs-review": "NEEDS REVIEW",
      "needs-fix": "NEEDS FIX",
      incomplete: "INCOMPLETE",
      error: "ERROR"
    }
  },
  "zh-TW": {
    skillsInspected: (n) => `已檢查 ${n} 個技能`,
    findingsCount: (n) => `${n} 筆發現`,
    itemsNeedReview: (n) => `${n} 筆待審查`,
    noSkillsFound: (target) => `在 '${target}' 下未找到 SKILL.md。`,
    conflictPairs: (same, cross) => `衝突比對：同範圍 ${same} 組，跨範圍 ${cross} 組`,
    discoveryErrorsHeader: "探索錯誤：",
    skillsHeader: "技能清單：",
    findingsHeader: "發現項目：",
    skippedHeader: "略過項目：",
    ruleErrorsHeader: "規則執行錯誤：",
    resultLabel: "結果",
    statusOk: "正常",
    statusUnreadable: "無法讀取",
    statusErrors: (n) => `${n} 項錯誤`,
    statusNotes: (n) => `${n} 項提醒`,
    outcomes: {
      pass: "通過 (PASS)",
      empty: "未找到技能 (NO SKILLS)",
      "needs-review": "待審查 (NEEDS REVIEW)",
      "needs-fix": "需修正 (NEEDS FIX)",
      incomplete: "未完成 (INCOMPLETE)",
      error: "錯誤 (ERROR)"
    }
  }
};

function formatLocation(finding: Finding): string {
  if (!finding.location) {
    return finding.skillId ?? "-";
  }
  const { file, line, column } = finding.location;
  if (column && column > 1) {
    return `${file}:${line}:${column}`;
  }
  return `${file}:${line}`;
}

export function formatTerminalReport(
  report: ScanReport,
  locale: ReportLocale = "en"
): string {
  const t = LOCALES[locale] ?? LOCALES.en;
  const lines: string[] = [];

  const parts = [
    "SkillPeel",
    t.skillsInspected(report.summary.skillsTotal),
    t.findingsCount(report.summary.findingsTotal)
  ];
  if (report.summary.needsReviewCount > 0) {
    parts.push(t.itemsNeedReview(report.summary.needsReviewCount));
  }
  lines.push(parts.join(" · "));
  const pairs = report.summary.conflictPairs;
  if (pairs && report.summary.skillsTotal > 1) {
    lines.push(t.conflictPairs(pairs.sameScope, pairs.crossScope));
  }

  if (report.discoveryKind === "empty") {
    lines.push(t.noSkillsFound(report.target));
  }
  if (report.discoveryErrors?.length) {
    lines.push("", t.discoveryErrorsHeader);
    for (const err of report.discoveryErrors) {
      lines.push(`  - ${err.path} (${err.code})`);
    }
  }

  if (report.skills.length > 0) {
    lines.push("");
    lines.push(t.skillsHeader);
    for (const s of report.skills) {
      const statusLabel =
        s.parseStatus === "unreadable"
          ? t.statusUnreadable
          : s.errorCount > 0
            ? t.statusErrors(s.errorCount)
            : s.findingCount > 0
              ? t.statusNotes(s.findingCount)
              : t.statusOk;
      const displayName = s.name ? `${s.id} (${s.name})` : s.id;
      const plugin = s.plugin ? ` [${locale === "zh-TW" ? "外掛" : "plugin"} ${s.plugin.name}]` : "";
      lines.push(`  - ${displayName}${plugin}: ${statusLabel}`);
    }
  }

  if (report.findings.length > 0) {
    lines.push("");
    lines.push(t.findingsHeader);
    for (const f of report.findings) {
      const loc = formatLocation(f);
      const tag = f.standard === "platform-advisory" ? " [advisory]" : "";
      lines.push(
        `  ${f.severity}  ${f.ruleId.padEnd(10)}  ${loc}  ${f.message}${tag}`
      );
      if (f.location?.snippet) {
        lines.push(`                  > ${f.location.snippet}`);
      }
    }
  }

  if (report.skipped.length > 0) {
    lines.push("");
    lines.push(t.skippedHeader);
    for (const item of report.skipped) {
      lines.push(`  - ${item.path} (${item.reason}): ${item.detail}`);
    }
  }

  if (report.ruleErrors.length > 0) {
    lines.push("");
    lines.push(t.ruleErrorsHeader);
    for (const err of report.ruleErrors) {
      const scope = err.skillId ? ` [${err.skillId}]` : "";
      lines.push(`  - ${err.ruleId}${scope}: ${err.message}`);
    }
  }

  lines.push("");
  lines.push(`${t.resultLabel}  ${t.outcomes[report.outcome]}`);
  return lines.join("\n") + "\n";
}
