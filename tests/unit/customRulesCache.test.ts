import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, type TestContext } from "node:test";
import {
  inspectTarget,
  inspectTargetWithCache,
  validateConfigObject,
  type SkillRuleDefinition
} from "../../src/index.js";

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "peel-custom-rules-cache-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const target = path.join(root, "demo");
  const cacheFile = path.join(root, "cache", "scan.json");
  fs.mkdirSync(target);
  fs.writeFileSync(
    path.join(target, "SKILL.md"),
    "---\nname: demo\ndescription: Cache regression test skill.\n---\nSee [missing](missing.md).\n"
  );
  return { target, options: { mode: "check" as const, cacheFile } };
}

function customRule(message: string): SkillRuleDefinition {
  return {
    id: "TEST001",
    category: "structure",
    standard: "skillpeel",
    scope: "skill",
    defaultSeverity: "P2",
    summary: "Custom cache test rule",
    run: () => [
      {
        ruleId: "TEST001",
        category: "structure",
        standard: "skillpeel",
        severity: "P2",
        confidence: "confirmed",
        status: "warning",
        message,
        evidence: []
      }
    ]
  };
}

it("an explicit empty rule list leaves the default cache cold", t => {
  const { target, options } = fixture(t);
  const customOptions = { ...options, rules: [] };
  const custom = inspectTargetWithCache(target, customOptions);
  assert.deepEqual(custom, {
    report: inspectTarget(target, customOptions),
    cacheHit: false,
    rebuiltCache: false
  });
  assert.deepEqual(custom.report.findings, []);
  assert.equal(fs.existsSync(path.dirname(options.cacheFile)), false);

  const full = inspectTarget(target, options);
  assert.ok(full.findings.some(finding => finding.ruleId === "REF001"));
  const cold = inspectTargetWithCache(target, options);
  assert.deepEqual(cold, { report: full, cacheHit: false, rebuiltCache: false });
  const warm = inspectTargetWithCache(target, options);
  assert.deepEqual(warm, { report: full, cacheHit: true, rebuiltCache: false });
});

it("custom rules bypass a warm default cache without modifying it", t => {
  const { target, options } = fixture(t);
  const { cacheFile } = options;
  inspectTargetWithCache(target, options);
  const original = fs.readFileSync(cacheFile);
  const timestamp = new Date("2000-01-01T00:00:00Z");
  fs.utimesSync(cacheFile, timestamp, timestamp);
  const originalMtime = fs.statSync(cacheFile).mtimeMs;

  const customOptions = { ...options, rules: [customRule("Custom finding")] };
  const custom = inspectTargetWithCache(target, customOptions);
  assert.deepEqual(custom, {
    report: inspectTarget(target, customOptions),
    cacheHit: false,
    rebuiltCache: false
  });
  assert.deepEqual(custom.report.findings.map(finding => finding.message), ["Custom finding"]);
  assert.deepEqual(fs.readFileSync(cacheFile), original);
  assert.equal(fs.statSync(cacheFile).mtimeMs, originalMtime);
  assert.deepEqual(inspectTargetWithCache(target, options), {
    report: inspectTarget(target, options),
    cacheHit: true,
    rebuiltCache: false
  });
});

it("runs both custom implementations when their rule IDs are identical", t => {
  const { target, options } = fixture(t);
  const config = validateConfigObject({ onlyRules: ["REF001", "TEST001"] }, "custom.json");
  for (const message of ["First implementation", "Second implementation"]) {
    const customOptions = { ...options, config, rules: [customRule(message)] };
    const custom = inspectTargetWithCache(target, customOptions);
    assert.deepEqual(custom.report.findings.map(finding => finding.message), [message]);
    assert.deepEqual(custom, {
      report: inspectTarget(target, customOptions),
      cacheHit: false,
      rebuiltCache: false
    });
  }
  assert.equal(fs.existsSync(path.dirname(options.cacheFile)), false);
});

it("replaces a legacy cache that contains a custom report", t => {
  const { target, options } = fixture(t);
  const { cacheFile } = options;
  inspectTargetWithCache(target, options);
  const cache = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  // Keep the signature matching so the schema check must reject the old report.
  fs.writeFileSync(cacheFile, JSON.stringify({
    ...cache,
    cacheSchemaVersion: "0.4.0",
    report: inspectTarget(target, { ...options, rules: [] })
  }));

  const full = inspectTarget(target, options);
  const refreshed = inspectTargetWithCache(target, options);
  assert.deepEqual(refreshed, { report: full, cacheHit: false, rebuiltCache: false });
  assert.deepEqual(inspectTargetWithCache(target, options), {
    report: full,
    cacheHit: true,
    rebuiltCache: false
  });
});
