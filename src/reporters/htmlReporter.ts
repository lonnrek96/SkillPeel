import type { ScanReport } from "../core/model/types.js";
import { getReportDiagnostics, relativeReportPath } from "./reportDiagnostics.js";

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render a self-contained, 100% offline HTML report with rule/severity filtering (SP-31).
 * All inspected text is strictly escaped so untrusted skill content renders only as plain text.
 */
export function formatHtmlReport(report: ScanReport): string {
  const { executionSuccessful, outcome, diagnostics } = getReportDiagnostics(report);
  const target = escapeHtml(relativeReportPath(report.target) ?? ".");
  const status = escapeHtml(outcome.toUpperCase());
  const findingsUnavailable = outcome === "error" ? "The scan failed. Any findings shown are partial."
    : "The scan was incomplete. Any findings shown are partial.";
  const diagnosticsHtml = diagnostics.map(({ code, message, path, ruleId }) => {
    const rule = ruleId ? ` Rule <code>${escapeHtml(ruleId)}</code>.` : "";
    const location = path ? ` Location <code>${escapeHtml(path)}</code>.` : "";
    return `    <li><code>${escapeHtml(code)}</code> ${escapeHtml(message)}${rule}${location}</li>`;
  }).join("\n");
  const diagnosticsSection = diagnosticsHtml ? `<section aria-labelledby="scan-diagnostics">
  <h2 id="scan-diagnostics">Scan diagnostics</h2>
  <ul>
${diagnosticsHtml}
  </ul>
</section>` : "";
  const conflictPairs = report.summary.conflictPairs;
  const conflicts = conflictPairs
    ? `<div class="meta">Conflict pairs · Same scope: ${escapeHtml(String(conflictPairs.sameScope))} · Cross scope: ${escapeHtml(String(conflictPairs.crossScope))}</div>`
    : "";
  const emptyFindings = !executionSuccessful ? "No findings were recorded before the scan stopped."
    : outcome === "empty" ? "No skills were inspected."
    : "No findings.";
  const ruleIds = Array.from(new Set(report.findings.map((f) => f.ruleId))).sort();

  const rowsHtml = report.findings
    .map((f) => {
      const file = relativeReportPath(f.location?.file);
      const loc = f.location && file
        ? `${file}:${f.location.line}${f.location.column && f.location.column > 1 ? `:${f.location.column}` : ""}`
        : relativeReportPath(f.skillId) ?? "-";
      const snippet = f.location?.snippet
        ? `<pre class="snippet">${escapeHtml(f.location.snippet)}</pre>`
        : "";
      const suggestion = f.suggestion
        ? `<div class="suggestion">${escapeHtml(f.suggestion)}</div>`
        : "";
      return `<tr data-severity="${escapeHtml(f.severity)}" data-rule="${escapeHtml(f.ruleId)}">
        <td><span class="sev sev-${escapeHtml(f.severity)}">${escapeHtml(f.severity)}</span></td>
        <td><code>${escapeHtml(f.ruleId)}</code></td>
        <td><code>${escapeHtml(loc)}</code></td>
        <td>${escapeHtml(f.message)}${snippet}${suggestion}</td>
      </tr>`;
    })
    .join("\n");

  const ruleOptions = ruleIds
    .map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`)
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SkillPeel Report — ${target}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 2rem; color: #1f2937; background: #f9fafb; }
  header { margin-bottom: 1.5rem; }
  .meta { color: #4b5563; font-size: 0.9rem; }
  .controls { display: flex; gap: 1rem; margin: 1rem 0; flex-wrap: wrap; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e5e7eb; }
  th, td { text-align: left; padding: 0.65rem 0.75rem; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  th { background: #f3f4f6; }
  .sev { padding: 0.15rem 0.45rem; border-radius: 4px; font-weight: 600; font-size: 0.8rem; }
  .sev-P0, .sev-P1 { background: #fee2e2; color: #991b1b; }
  .sev-P2 { background: #fef3c7; color: #92400e; }
  .sev-P3 { background: #e0f2fe; color: #075985; }
  .snippet { margin: 0.35rem 0 0; padding: 0.35rem 0.5rem; background: #f3f4f6; font-size: 0.85rem; overflow-x: auto; }
  .suggestion { margin-top: 0.25rem; color: #4b5563; font-size: 0.85rem; }
</style>
</head>
<body>
<header>
  <h1>SkillPeel Report</h1>
  <div class="meta">Target: <code>${target}</code> · Skills: ${escapeHtml(String(report.summary.skillsTotal))} · Findings: <strong id="total-count">${escapeHtml(String(report.summary.findingsTotal))}</strong> · Outcome: <strong>${status}</strong></div>
  ${conflicts}
</header>
${executionSuccessful ? "" : `<p><strong>${findingsUnavailable}</strong></p>`}
${diagnosticsSection}
<div class="controls">
  <label>Severity:
    <select id="sev-filter">
      <option value="">All</option>
      <option value="P0">P0</option>
      <option value="P1">P1</option>
      <option value="P2">P2</option>
      <option value="P3">P3</option>
    </select>
  </label>
  <label>Rule:
    <select id="rule-filter">
      <option value="">All</option>
      ${ruleOptions}
    </select>
  </label>
</div>
<table>
  <thead>
    <tr><th>Severity</th><th>Rule</th><th>Location</th><th>Details</th></tr>
  </thead>
  <tbody id="findings-body">
    ${rowsHtml || `<tr><td colspan="4">${emptyFindings}</td></tr>`}
  </tbody>
</table>
<script>
(function () {
  var sev = document.getElementById('sev-filter');
  var rule = document.getElementById('rule-filter');
  var rows = document.querySelectorAll('#findings-body tr[data-rule]');
  function apply() {
    var s = sev.value, r = rule.value;
    rows.forEach(function (tr) {
      var okS = !s || tr.getAttribute('data-severity') === s;
      var okR = !r || tr.getAttribute('data-rule') === r;
      tr.style.display = (okS && okR) ? '' : 'none';
    });
  }
  sev.addEventListener('change', apply);
  rule.addEventListener('change', apply);
})();
</script>
</body>
</html>
`;
}
