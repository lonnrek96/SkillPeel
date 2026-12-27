import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RuleEngine,
  parseSkillDocument,
  type DiscoveryResult,
  type PlatformKind
} from "../../src/index.js";
import type { SkillPeelConfig } from "../../src/core/config/config.js";
import {
  conflictRules,
  conflictTriggerOverlapRule
} from "../../src/rules/conflict/conflictRules.js";

function makeSkill(
  id: string,
  name: string,
  scope: string,
  description: string,
  platform?: PlatformKind
) {
  return parseSkillDocument({
    id,
    dirName: id,
    rootRelativePath: id,
    entryFile: `${id}/SKILL.md`,
    scope,
    platform,
    content: `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n`
  });
}

function makeDiscovery(): DiscoveryResult {
  return {
    mode: "scan",
    targetLabel: "conflicts",
    rootRealPath: null,
    kind: "skill-collection",
    skills: [
      makeSkill("duplicate-a", "duplicate", "local", ""),
      makeSkill("duplicate-b", "duplicate", "local", ""),
      makeSkill("duplicate-copy", "duplicate", "remote", ""),
      makeSkill("collaborator-a", "collaborator-a", "collaboration", "Delegate to collaborator-b"),
      makeSkill("collaborator-b", "collaborator-b", "collaboration", "Prepare summaries"),
      makeSkill("weak-a", "weak-a", "weak", "review invoice monthly totals vendor"),
      makeSkill("weak-b", "weak-b", "weak", "review invoice refund payment overdue"),
      makeSkill("strong-a", "strong-a", "strong", "audit records quarterly"),
      makeSkill("strong-b", "strong-b", "strong", "audit records yearly")
    ],
    skipped: [],
    errors: []
  };
}

describe("conflict analysis", () => {
  it("analyzes the collection once per run and recomputes for the same input", () => {
    const discovery = makeDiscovery();
    const engine = new RuleEngine(conflictRules);
    let filterCalls = 0;
    discovery.skills = new Proxy(discovery.skills, {
      get(skills, property, receiver) {
        if (property === "filter") {
          filterCalls += 1;
        }
        return Reflect.get(skills, property, receiver);
      }
    });

    function run(config?: SkillPeelConfig) {
      filterCalls = 0;
      const report = engine.run(discovery, config);
      assert.deepEqual(report.ruleErrors, []);
      return {
        filterCalls,
        ruleIds: [...new Set(report.findings.map((finding) => finding.ruleId))].sort()
      };
    }

    // The engine also filters skills for its report summary. Measure that work
    // with every conflict rule disabled to isolate the analyzer's input pass.
    const baseline = run({ onlyRules: [] });
    assert.deepEqual(baseline.ruleIds, []);
    const first = run();
    assert.equal(first.filterCalls, baseline.filterCalls + 1);
    assert.deepEqual(first.ruleIds, ["CONFLICT001", "CONFLICT002", "CONFLICT003", "CONFLICT004"]);
    assert.deepEqual(run(), first);

    const triggerDisabled = run({ rules: { CONFLICT002: false } });
    assert.equal(triggerDisabled.filterCalls, first.filterCalls);
    assert.deepEqual(triggerDisabled.ruleIds, ["CONFLICT001", "CONFLICT003", "CONFLICT004"]);

    discovery.skills.splice(
      0,
      discovery.skills.length,
      makeSkill("unrelated-a", "unrelated-a", "local", "Summarize expenses"),
      makeSkill("unrelated-b", "unrelated-b", "local", "Resize photographs")
    );
    assert.deepEqual(run(), { filterCalls: first.filterCalls, ruleIds: [] });
  });

  it("applies the configured trigger threshold before rounding and keeps it local to each run", () => {
    const discovery = makeDiscovery();
    const engine = new RuleEngine(conflictRules);
    const baseline = engine.run(discovery);
    const triggerSkills = (report: typeof baseline) =>
      report.findings
        .filter((finding) => finding.ruleId === "CONFLICT002")
        .map((finding) => finding.skillId)
        .sort();
    const withThreshold = (similarityThreshold: number) =>
      engine.run(discovery, { rules: { CONFLICT002: { options: { similarityThreshold } } } });
    const otherFindings = (report: typeof baseline) =>
      report.findings.filter((finding) => finding.ruleId !== "CONFLICT002");

    assert.deepEqual(triggerSkills(baseline), ["strong-a"]);
    assert.equal(
      baseline.findings.find((finding) => finding.ruleId === "CONFLICT002")?.meta?.["similarity"],
      0.567
    );

    const relaxed = withThreshold(0.33);
    assert.deepEqual(triggerSkills(relaxed), ["strong-a", "weak-a"]);
    assert.deepEqual(otherFindings(relaxed), otherFindings(baseline));

    const strict = withThreshold(0.567);
    assert.deepEqual(triggerSkills(strict), []);
    assert.deepEqual(otherFindings(strict), otherFindings(baseline));
    assert.deepEqual(engine.run(discovery).findings, baseline.findings);
  });

  it("skips threshold evaluation when the trigger rule is disabled or excluded", () => {
    const discovery = makeDiscovery();
    const engine = new RuleEngine(conflictRules);
    const options = {
      get similarityThreshold(): number {
        return assert.fail("A disabled rule must not read its similarity threshold");
      }
    };
    const disabled = engine.run(discovery, { rules: { CONFLICT002: { enabled: false, options } } });
    assert.deepEqual(disabled.ruleErrors, []);
    assert.deepEqual(
      [...new Set(disabled.findings.map((finding) => finding.ruleId))].sort(),
      ["CONFLICT001", "CONFLICT003", "CONFLICT004"]
    );

    const excluded = engine.run(discovery, {
      onlyRules: ["CONFLICT001"],
      rules: { CONFLICT002: { options } }
    });
    assert.deepEqual(excluded.ruleErrors, []);
    assert.deepEqual(excluded.findings.map((finding) => finding.ruleId), ["CONFLICT001"]);
  });

  it("supports direct rule calls without the engine's overlap provider", () => {
    const discovery = makeDiscovery();
    for (const rule of conflictRules) {
      const findings = rule.run({
        discovery,
        skills: discovery.skills,
        config: { enabled: true, severity: rule.defaultSeverity, options: {} }
      });
      assert.ok(findings.length > 0, rule.id);
      assert.ok(findings.every((finding) => finding.ruleId === rule.id), rule.id);
    }

    const findings = conflictTriggerOverlapRule.run({
      discovery,
      skills: discovery.skills,
      config: {
        enabled: true,
        severity: conflictTriggerOverlapRule.defaultSeverity,
        options: { similarityThreshold: 0.33 }
      }
    });
    assert.deepEqual(findings.map((finding) => finding.skillId).sort(), ["strong-a", "weak-a"]);
  });

  it("identifies both platforms and scopes for copies with the same scope label", () => {
    const discovery = makeDiscovery();
    discovery.skills = [
      makeSkill("primary-copy", "shared", "local", "", "codex"),
      makeSkill("secondary-copy", "shared", "local", "", "claude-code")
    ];
    const report = new RuleEngine(conflictRules).run(discovery);
    assert.deepEqual(report.findings.map((finding) => finding.ruleId), ["CONFLICT003"]);
    const copy = report.findings[0]!;
    assert.equal(copy.meta?.["leftPlatform"], "codex");
    assert.equal(copy.meta?.["rightPlatform"], "claude-code");
    assert.equal(copy.meta?.["leftScope"], "local");
    assert.equal(copy.meta?.["rightScope"], "local");
    assert.match(copy.message, /platform 'codex', scope 'local'/);
    assert.match(copy.message, /platform 'claude-code', scope 'local'/);
  });
});
