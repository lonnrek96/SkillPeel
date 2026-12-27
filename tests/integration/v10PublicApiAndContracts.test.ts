import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../../src/cli/cli.js";
import {
  exitCodeForReport,
  formatTerminalReport,
  inspectTarget,
  listAllRuleDocumentation,
  validateAgainstSchema,
  EXIT_NEEDS_FIX,
  EXIT_PASS,
  type ScanReport
} from "../../src/index.js";

function invoke(argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = runCli(argv, {
    stdout: (s) => (stdout += s),
    stderr: (s) => (stderr += s)
  });
  return { code, stdout, stderr };
}

describe("v1.0 (SP-50..SP-55): public Node API parity, Agent Skill self-lint, schema contract, en/zh-TW parity, and rule docs sync", () => {
  const examplesDir = path.resolve(process.cwd(), "examples/skills");
  const skillEntryDir = path.resolve(process.cwd(), "skills/skillpeel");
  const reportSchema = JSON.parse(
    fs.readFileSync(
      path.resolve(process.cwd(), "schemas/scan-report.schema.json"),
      "utf8"
    )
  ) as Record<string, unknown>;

  it("SP-50: public Node.js API returns identical findings and exit code as CLI", () => {
    const apiReport = inspectTarget(examplesDir, { mode: "scan" });
    const cliRes = invoke(["scan", examplesDir, "--format", "json"]);
    const cliReport = JSON.parse(cliRes.stdout) as ScanReport;

    assert.equal(exitCodeForReport(apiReport), cliRes.code);
    assert.equal(cliRes.code, EXIT_NEEDS_FIX);
    assert.equal(apiReport.summary.findingsTotal, cliReport.summary.findingsTotal);
    assert.deepEqual(apiReport.findings, cliReport.findings);
  });

  it("SP-51: bundled Agent Skill entry (skills/skillpeel/SKILL.md) passes SkillPeel check cleanly", () => {
    const report = inspectTarget(skillEntryDir, { mode: "check" });
    assert.equal(report.completeness, "complete");
    assert.equal(report.outcome, "pass");
    assert.equal(report.summary.findingsTotal, 0);
    assert.equal(exitCodeForReport(report), EXIT_PASS);
  });

  it("SP-52: JSON Schema accepts valid additive consumer updates and flags breaking removals", () => {
    const report = inspectTarget(examplesDir, { mode: "scan" });
    assert.equal(validateAgainstSchema(report, reportSchema).valid, true);

    // Breaking change: removing required field `outcome` must be detected
    const broken: Record<string, unknown> = { ...report };
    delete broken["outcome"];
    const res = validateAgainstSchema(broken, reportSchema);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes("outcome")));
  });

  it("SP-53: English and Traditional Chinese reports preserve identical rule IDs, locations, counts, and exit codes", () => {
    const en = invoke(["scan", examplesDir, "--lang", "en"]);
    const zh = invoke(["scan", examplesDir, "--lang", "zh-TW"]);

    assert.equal(en.code, zh.code);
    assert.equal(en.code, EXIT_NEEDS_FIX);
    assert.match(en.stdout, /REF001/);
    assert.match(zh.stdout, /REF001/);
    assert.match(en.stdout, /broken-ref-skill\/SKILL\.md:8/);
    assert.match(zh.stdout, /broken-ref-skill\/SKILL\.md:8/);
    assert.match(en.stdout, /Result\s+NEEDS FIX/);
    assert.match(zh.stdout, /結果\s+需修正/);

    // Verify unknown locale falls back cleanly to English in reporter
    const report = inspectTarget(examplesDir, { mode: "scan" });
    const fallback = formatTerminalReport(
      report,
      "fr" as unknown as "en"
    );
    assert.match(fallback, /Result\s+NEEDS FIX/);
  });

  it("SP-54: docs/rules/README.md documents every public rule in explain catalog", () => {
    const docsText = fs.readFileSync(
      path.resolve(process.cwd(), "docs/rules/README.md"),
      "utf8"
    );
    const catalog = listAllRuleDocumentation();
    assert.ok(catalog.length >= 20);
    for (const rule of catalog) {
      assert.ok(
        docsText.includes(`\`${rule.id}\``),
        `Missing rule '${rule.id}' in docs/rules/README.md`
      );
    }
  });
});
