import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  buildSkillReferenceGraph,
  discoverTarget,
  estimateSkillCost,
  inspectTarget,
  validateAgainstSchema
} from "../../src/index.js";

interface FixtureCase {
  scenario: string;
  files: Record<string, string>;
  expected: Array<Record<string, unknown>>;
}

interface FixtureGroups {
  SP07: FixtureCase[];
  SP08: FixtureCase[];
  SP09: FixtureCase[];
}

function loadFixtures(): FixtureGroups {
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

function withMaterialized(
  files: Record<string, string>,
  fn: (dir: string) => void
): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-sp0709-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf8");
    }
    fn(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

describe("SP-07, SP-08, SP-09 & SP-10 schema validation against deterministic fixtures", () => {
  const fixtures = loadFixtures();
  const reportSchema = JSON.parse(
    fs.readFileSync(
      path.resolve(process.cwd(), "schemas/scan-report.schema.json"),
      "utf8"
    )
  ) as Record<string, unknown>;

  it("SP-07: computes layered zh/en cost (description=4, body=17, on-demand=6), deduplicates links, excludes unlinked, keeps dynamic unknown", () => {
    const sp07 = fixtures.SP07[0]!;
    withMaterialized(sp07.files, (dir) => {
      const discovery = discoverTarget(dir, { mode: "scan" });
      assert.equal(discovery.skills.length, 1);
      const skill = discovery.skills[0]!;
      const graph = buildSkillReferenceGraph(skill);
      const cost = estimateSkillCost(skill, graph);

      assert.equal(cost.descriptionUnits, 4);
      assert.equal(cost.bodyUnits, 17);
      assert.equal(cost.onDemandUnits, 6);
      assert.equal(cost.knownTotalUnits, 27);
      assert.equal(cost.onDemandResources.length, 1);
      assert.equal(cost.onDemandResources[0]?.relativePath, "report/docs/a.md");
      assert.equal(cost.onDemandResources[0]?.referenceCount, 2);
      assert.deepEqual(cost.excludedResources, ["report/old.md"]);
      assert.equal(cost.hasUnknownDynamicCost, true);
      assert.deepEqual(cost.dynamicReferences, ["{topic}.md"]);

      // Budget rule triggers when low budget is configured
      const report = inspectTarget(dir, {
        mode: "scan",
        config: {
          rules: {
            COST001: { enabled: true, options: { maxBodyUnits: 10 } }
          }
        }
      });
      const costFindings = report.findings.filter((f) => f.ruleId === "COST001");
      assert.equal(costFindings.length, 1);
      assert.equal(costFindings[0]?.meta?.["layer"], "body");
      assert.equal(costFindings[0]?.meta?.["units"], 17);
      assert.equal(validateAgainstSchema(report, reportSchema).valid, true);
    });
  });

  it("SP-08: distinguishes same-scope duplicate, cross-scope copy, collaboration, trigger overlap, and unrelated skills", () => {
    const byScenario = new Map(fixtures.SP08.map((c) => [c.scenario, c]));

    // 1. 同範圍同名 -> CONFLICT001 (needs-review, NOT hard P1 error)
    withMaterialized(byScenario.get("同範圍同名")!.files, (dir) => {
      const report = inspectTarget(dir, { mode: "scan" });
      const hits = report.findings.filter((f) => f.ruleId === "CONFLICT001");
      assert.equal(hits.length, 1);
      assert.equal(hits[0]?.status, "needs-review");
      assert.ok((hits[0]?.evidence.length ?? 0) >= 4);
    });

    // 2. 跨平台副本 -> CONFLICT003 (status unknown)
    withMaterialized(byScenario.get("跨平台副本")!.files, (dir) => {
      const report = inspectTarget(dir, { mode: "scan" });
      const hits = report.findings.filter((f) => f.ruleId === "CONFLICT003");
      assert.equal(hits.length, 1);
      assert.equal(hits[0]?.status, "unknown");
    });

    // 3. 刻意協作 -> CONFLICT004 (observation only)
    withMaterialized(byScenario.get("刻意協作")!.files, (dir) => {
      const report = inspectTarget(dir, { mode: "scan" });
      const hits = report.findings.filter((f) => f.ruleId === "CONFLICT004");
      assert.equal(hits.length, 1);
      assert.equal(hits[0]?.status, "info");
    });

    // 4. 觸發近似 -> CONFLICT002 (candidate, not error)
    withMaterialized(byScenario.get("觸發近似")!.files, (dir) => {
      const report = inspectTarget(dir, { mode: "scan" });
      const hits = report.findings.filter((f) => f.ruleId === "CONFLICT002");
      assert.equal(hits.length, 1);
      assert.equal(hits[0]?.status, "needs-review");
      assert.notEqual(hits[0]?.severity, "P1");
    });

    // 5. 用途相異 -> zero conflict findings
    withMaterialized(byScenario.get("用途相異")!.files, (dir) => {
      const report = inspectTarget(dir, { mode: "scan" });
      const conflicts = report.findings.filter((f) =>
        f.ruleId.startsWith("CONFLICT")
      );
      assert.equal(conflicts.length, 0);
    });
  });

  it("SP-09: detects renamed/unknown argparse options with dual-file evidence, accepts aliases, and keeps dynamic delegation unknown", () => {
    const byScenario = new Map(fixtures.SP09.map((c) => [c.scenario, c]));

    // 1. Static options + alias + rename
    withMaterialized(byScenario.get("靜態選項與改名")!.files, (dir) => {
      const report = inspectTarget(dir, { mode: "scan" });
      const drift = report.findings.filter((f) => f.ruleId === "DRIFT001");
      assert.equal(drift.length, 1);
      assert.equal(drift[0]?.location?.file, "report/SKILL.md");
      assert.equal(drift[0]?.location?.line, 7);
      assert.equal(drift[0]?.meta?.["flag"], "--save");
      assert.equal(drift[0]?.meta?.["renamedTo"], "--output");
      // Evidence includes both SKILL.md and report/cli.py
      const filesInEvidence = new Set(
        drift[0]?.evidence.map((e) => e.location.file)
      );
      assert.ok(filesInEvidence.has("report/SKILL.md"));
      assert.ok(filesInEvidence.has("report/cli.py"));
      assert.equal(validateAgainstSchema(report, reportSchema).valid, true);
    });

    // 2. Dynamic delegation -> DRIFT003 unknown, zero DRIFT001 errors
    withMaterialized(byScenario.get("動態委派")!.files, (dir) => {
      const report = inspectTarget(dir, { mode: "scan" });
      assert.equal(
        report.findings.filter((f) => f.ruleId === "DRIFT001").length,
        0
      );
      const dyn = report.findings.filter((f) => f.ruleId === "DRIFT003");
      assert.equal(dyn.length, 1);
      assert.equal(dyn[0]?.status, "unknown");
      assert.equal(dyn[0]?.location?.line, 5);
    });
  });
});
