import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DuplicateRuleError,
  RuleEngine,
  exitCodeForReport,
  parseSkillDocument,
  EXIT_INCOMPLETE_OR_ERROR,
  type DiscoveryResult,
  type SkillRuleDefinition
} from "../../src/index.js";

function makeDiscovery(): DiscoveryResult {
  const skill = parseSkillDocument({
    id: "demo",
    dirName: "demo",
    rootRelativePath: "demo",
    entryFile: "demo/SKILL.md",
    content:
      "---\nname: demo\ndescription: Demo skill for testing the rule engine.\n---\nHello.\n"
  });
  return {
    mode: "check",
    targetLabel: "demo",
    rootRealPath: null,
    kind: "single-skill",
    skills: [skill],
    skipped: [],
    errors: []
  };
}

describe("SP-04: rule engine, config, and result model", () => {
  it("rejects duplicate rule IDs immediately", () => {
    const rule: SkillRuleDefinition = {
      id: "TEST001",
      category: "structure",
      standard: "skillpeel",
      scope: "skill",
      defaultSeverity: "P2",
      summary: "Test rule",
      run: () => []
    };
    const engine = new RuleEngine([rule]);
    assert.throws(() => engine.register(rule), DuplicateRuleError);
  });

  it("supports toggling individual rules and isolating a single rule", () => {
    const ruleA: SkillRuleDefinition = {
      id: "TEST_A",
      category: "structure",
      standard: "skillpeel",
      scope: "skill",
      defaultSeverity: "P2",
      summary: "Emits A",
      run: ({ skill }) => [
        {
          ruleId: "TEST_A",
          category: "structure",
          standard: "skillpeel",
          severity: "P2",
          confidence: "confirmed",
          status: "warning",
          skillId: skill.id,
          message: "Finding A",
          evidence: []
        }
      ]
    };
    const ruleB: SkillRuleDefinition = {
      id: "TEST_B",
      category: "structure",
      standard: "skillpeel",
      scope: "skill",
      defaultSeverity: "P1",
      summary: "Emits B",
      run: ({ skill }) => [
        {
          ruleId: "TEST_B",
          category: "structure",
          standard: "skillpeel",
          severity: "P1",
          confidence: "confirmed",
          status: "error",
          skillId: skill.id,
          message: "Finding B",
          evidence: []
        }
      ]
    };

    const engine = new RuleEngine([ruleA, ruleB]);
    const discovery = makeDiscovery();

    const both = engine.run(discovery);
    assert.deepEqual(
      both.findings.map((f) => f.ruleId),
      ["TEST_B", "TEST_A"] // P1 sorted before P2
    );

    const disableB = engine.run(discovery, { rules: { TEST_B: false } });
    assert.deepEqual(
      disableB.findings.map((f) => f.ruleId),
      ["TEST_A"]
    );
    assert.equal(disableB.outcome, "needs-review");

    const onlyA = engine.run(discovery, { onlyRules: ["TEST_A"] });
    assert.deepEqual(
      onlyA.findings.map((f) => f.ruleId),
      ["TEST_A"]
    );
  });

  it("never treats a throwing rule as pass; marks scan incomplete with exit code 2", () => {
    const crashingRule: SkillRuleDefinition = {
      id: "CRASH001",
      category: "structure",
      standard: "skillpeel",
      scope: "skill",
      defaultSeverity: "P1",
      summary: "Always throws",
      run: () => {
        throw new Error("boom in rule");
      }
    };

    const engine = new RuleEngine([crashingRule]);
    const report = engine.run(makeDiscovery());

    assert.equal(report.completeness, "incomplete");
    assert.equal(report.outcome, "incomplete");
    assert.equal(report.ruleErrors.length, 1);
    assert.equal(report.ruleErrors[0]?.ruleId, "CRASH001");
    assert.match(report.ruleErrors[0]?.message ?? "", /boom in rule/);
    assert.equal(exitCodeForReport(report), EXIT_INCOMPLETE_OR_ERROR);
  });
});
