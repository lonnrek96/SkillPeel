import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { inspectTarget } from "../../src/index.js";

interface FixtureCase {
  scenario: string;
  files: Record<string, string>;
  expected: Array<Record<string, unknown>>;
}

interface FixtureGroups {
  SP05: FixtureCase[];
  SP06: FixtureCase[];
}

function loadPythonAcceptanceFixtures(): FixtureGroups {
  const scriptPath = path.resolve(
    process.cwd(),
    "tests/test_acceptance_fixtures.py"
  );
  const stdout = execFileSync("python3", ["-I", "-B", scriptPath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
  return JSON.parse(stdout) as FixtureGroups;
}

function materializeAndInspect(files: Record<string, string>) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-fixture-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf8");
    }
    const report = inspectTarget(tmp, { mode: "scan" });
    return { report, tmp };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

describe("SP-05 & SP-06: structure and reference integrity rules against deterministic fixtures", () => {
  const fixtures = loadPythonAcceptanceFixtures();

  it("matches all five SP-05 scenarios and separates platform advisories from spec errors", () => {
    const byScenario = new Map(fixtures.SP05.map((c) => [c.scenario, c]));

    // 1. 合法但可改善 -> zero spec errors, platform advisory separated
    const valid = materializeAndInspect(
      byScenario.get("合法但可改善")!.files
    ).report;
    const specErrors = valid.findings.filter(
      (f) => f.standard === "agent-skills" && f.severity === "P1"
    );
    const advisories = valid.findings.filter(
      (f) => f.standard === "platform-advisory"
    );
    assert.equal(specErrors.length, 0);
    assert.equal(advisories.length, 1);
    assert.equal(advisories[0]?.ruleId, "STRUCT006");
    assert.equal(advisories[0]?.location?.line, 3);

    // 2. 缺少 name -> STRUCT003
    const noName = materializeAndInspect(
      byScenario.get("缺少 name")!.files
    ).report;
    assert.ok(noName.findings.some((f) => f.ruleId === "STRUCT003"));
    assert.ok(!noName.findings.some((f) => f.ruleId === "STRUCT004"));

    // 3. 缺少 description -> STRUCT004
    const noDesc = materializeAndInspect(
      byScenario.get("缺少 description")!.files
    ).report;
    assert.ok(noDesc.findings.some((f) => f.ruleId === "STRUCT004"));
    assert.ok(!noDesc.findings.some((f) => f.ruleId === "STRUCT003"));

    // 4. 無效 YAML -> STRUCT002 only, no guessed missing fields
    const badYaml = materializeAndInspect(
      byScenario.get("無效 YAML")!.files
    ).report;
    assert.ok(badYaml.findings.some((f) => f.ruleId === "STRUCT002"));
    assert.ok(!badYaml.findings.some((f) => f.ruleId === "STRUCT003"));
    assert.ok(!badYaml.findings.some((f) => f.ruleId === "STRUCT004"));

    // 5. 目錄名稱不符 -> STRUCT005 at line 2
    const mismatch = materializeAndInspect(
      byScenario.get("目錄名稱不符")!.files
    ).report;
    const mismatchFinding = mismatch.findings.find(
      (f) => f.ruleId === "STRUCT005"
    );
    assert.ok(mismatchFinding);
    assert.equal(mismatchFinding.location?.file, "report/SKILL.md");
    assert.equal(mismatchFinding.location?.line, 2);
  });

  it("matches all SP-06 reference graph behaviors (direct, missing, indirect, cycle, case, dynamic, orphan)", () => {
    const sp06 = fixtures.SP06[0]!;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-sp06-"));
    try {
      for (const [rel, content] of Object.entries(sp06.files)) {
        const full = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content, "utf8");
      }

      const report = inspectTarget(tmp, { mode: "scan" });

      // Missing target: gone.md at line 6 -> REF001
      const missing = report.findings.filter((f) => f.ruleId === "REF001");
      assert.equal(missing.length, 1);
      assert.equal(missing[0]?.location?.file, "report/SKILL.md");
      assert.equal(missing[0]?.location?.line, 6);
      assert.equal(missing[0]?.meta?.["missingPath"], "report/gone.md");

      // Case mismatch: guide.md vs Guide.md at line 7 -> REF003 (status unknown)
      const caseMismatch = report.findings.filter((f) => f.ruleId === "REF003");
      assert.equal(caseMismatch.length, 1);
      assert.equal(caseMismatch[0]?.location?.line, 7);
      assert.equal(caseMismatch[0]?.status, "unknown");
      assert.equal(caseMismatch[0]?.meta?.["actualPath"], "report/Guide.md");

      // Dynamic reference: {topic}.md at line 8 -> REF005 (NOT reported as REF001)
      const dynamic = report.findings.filter((f) => f.ruleId === "REF005");
      assert.equal(dynamic.length, 1);
      assert.equal(dynamic[0]?.location?.line, 8);
      assert.equal(dynamic[0]?.status, "unknown");

      // Cycle: docs/a.md -> docs/b.md -> docs/a.md -> REF004 (observation only)
      const cycles = report.findings.filter((f) => f.ruleId === "REF004");
      assert.equal(cycles.length, 1);
      assert.deepEqual(cycles[0]?.meta?.["cyclePath"], [
        "report/docs/a.md",
        "report/docs/b.md",
        "report/docs/a.md"
      ]);

      // Orphan candidate: report/old.md -> REF002 (candidate only, file still exists)
      // Notice docs/a.md, docs/b.md (indirect), and Guide.md (case match) are NOT orphans!
      const orphans = report.findings.filter((f) => f.ruleId === "REF002");
      assert.equal(orphans.length, 1);
      assert.equal(orphans[0]?.location?.file, "report/old.md");
      assert.equal(orphans[0]?.status, "needs-review");
      assert.equal(orphans[0]?.meta?.["hasDynamicReferences"], true);
      assert.ok(fs.existsSync(path.join(tmp, "report/old.md")));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("flags escaping/absolute local paths (REF006) and ignores links inside fenced or inline code", () => {
    const report = materializeAndInspect({
      "demo/SKILL.md": [
        "---",
        "name: demo",
        "description: Check code block isolation and escaping paths.",
        "---",
        "Inline `[fake](nope.md)` should be ignored.",
        "```md",
        "[fenced](also-nope.md)",
        "```",
        "Bad [escape](../outside.md) and [abs](/etc/hosts).",
        "External [spec](https://agentskills.io/specification) is ignored."
      ].join("\n") + "\n"
    }).report;

    assert.equal(
      report.findings.filter((f) => f.ruleId === "REF001").length,
      0
    );
    const escaping = report.findings.filter((f) => f.ruleId === "REF006");
    assert.equal(escaping.length, 2);
    assert.equal(escaping[0]?.location?.line, 9);
    assert.equal(escaping[1]?.location?.line, 9);
  });
});
