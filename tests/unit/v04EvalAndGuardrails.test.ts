import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  compareEvalRuns,
  EvalCaseValidationError,
  importExternalReport,
  MockEvalProvider,
  ModelProviderGuard,
  runEvalSuite,
  validateEvalCases,
  type EvalCase
} from "../../src/index.js";

describe("v0.4 (SP-39..SP-49): offline eval suite, mock provider, external report importer, and cost/privacy guardrails", () => {
  it("SP-39: validates eval cases and points to exact index and missing field", () => {
    assert.throws(
      () => validateEvalCases([{ id: "c1", mode: "negative" }]),
      (err: unknown) =>
        err instanceof EvalCaseValidationError &&
        err.caseIndex === 0 &&
        err.field === "prompt"
    );
  });

  it("SP-40..SP-46 & SP-49: runs all eval modes offline with mock provider, handles failure/timeout/cancel, and flags incomparable runs", async () => {
    const cases: EvalCase[] = [
      {
        id: "pos-hit",
        mode: "implicit-positive",
        prompt: "Summarize this CSV report",
        visibleSkills: ["report", "lint"],
        expectedSelection: ["report"],
        judgmentMethod: "exact-set"
      },
      {
        id: "pos-miss",
        mode: "implicit-positive",
        prompt: "Check spelling in markdown",
        visibleSkills: ["report", "lint"],
        expectedSelection: ["lint"],
        judgmentMethod: "exact-set"
      },
      {
        id: "neg-ok",
        mode: "negative",
        prompt: "What is the weather tomorrow?",
        visibleSkills: ["report", "lint"],
        expectedSelection: [],
        judgmentMethod: "exact-set"
      },
      {
        id: "neg-false",
        mode: "negative",
        prompt: "Do not use report skill; just write a poem",
        visibleSkills: ["report"],
        expectedSelection: [],
        judgmentMethod: "exact-set"
      },
      {
        id: "exp-avail",
        mode: "explicit-mention",
        prompt: "Use $report on Q4 numbers",
        visibleSkills: ["report"],
        mentionedSkill: "report",
        expectedSelection: ["report"],
        judgmentMethod: "exact-set"
      },
      {
        id: "exp-unavail",
        mode: "explicit-mention",
        prompt: "Use $missing-skill",
        visibleSkills: ["report"],
        unavailableSkills: ["missing-skill"],
        mentionedSkill: "missing-skill",
        expectedSelection: [],
        judgmentMethod: "exact-set"
      },
      {
        id: "comp-collab",
        mode: "competition",
        prompt: "Draft and review the release notes",
        visibleSkills: ["draft", "review", "lint"],
        expectedSelection: ["draft", "review"],
        collaborationExpected: true,
        judgmentMethod: "exact-set"
      },
      {
        id: "ab-ok",
        mode: "paired-ab",
        prompt: "Refactor the parser",
        visibleSkills: ["refactor"],
        expectedSelection: ["refactor"],
        rubric: "code-quality-v1",
        judgmentMethod: "rubric-score"
      },
      {
        id: "ab-missing-arm",
        mode: "paired-ab",
        prompt: "Incomplete baseline comparison",
        visibleSkills: ["refactor"],
        expectedSelection: ["refactor"],
        rubric: "code-quality-v1",
        judgmentMethod: "rubric-score"
      },
      {
        id: "sem-contra",
        mode: "semantic-conflict",
        prompt: "Compare deployment rules",
        visibleSkills: ["deploy-a", "deploy-b"],
        expectedSelection: [],
        pairSources: { left: "deploy-a/SKILL.md", right: "deploy-b/SKILL.md" },
        humanReview: { verdict: "contradiction", note: "Conflicting push policy" },
        judgmentMethod: "semantic-review"
      },
      {
        id: "timeout-case",
        mode: "implicit-positive",
        prompt: "Simulate timeout",
        visibleSkills: ["report"],
        expectedSelection: ["report"],
        judgmentMethod: "exact-set"
      }
    ];

    const provider = new MockEvalProvider({
      "pos-miss": { status: "success", selectedSkills: [] },
      "neg-false": { status: "success", selectedSkills: ["report"] },
      "ab-ok": {
        status: "success",
        selectedSkills: ["refactor"],
        score: 0.9,
        usageUnits: 120,
        baselineScore: 0.6,
        baselineUsageUnits: 100
      },
      "ab-missing-arm": {
        status: "success",
        selectedSkills: ["refactor"],
        score: 0.8
        // missing baselineScore -> must be marked incomparable!
      },
      "timeout-case": {
        status: "timeout",
        selectedSkills: [],
        error: "Simulated 30s timeout"
      }
    });

    const summary = await runEvalSuite(cases, provider, { trialsPerCase: 1 });
    assert.equal(summary.isSimulated, true);
    assert.ok(summary.simulationNotice);
    assert.equal(summary.byMode.implicitPositive.correct, 1);
    assert.equal(summary.byMode.implicitPositive.missed, 1);
    assert.equal(summary.byMode.implicitPositive.incomplete, 1);
    assert.equal(summary.byMode.negative.correctReject, 1);
    assert.equal(summary.byMode.negative.falseTriggered, 1);
    assert.equal(summary.byMode.negative.falseTriggerRate, 0.5);
    assert.equal(summary.byMode.explicitMention.availableMatched, 1);
    assert.equal(summary.byMode.explicitMention.unavailableHandled, 1);
    assert.equal(summary.byMode.competition.matched, 1);
    assert.equal(summary.byMode.pairedAb.comparable, 1);
    assert.equal(summary.byMode.pairedAb.incomparable, 1);
    assert.equal(summary.byMode.pairedAb.avgQualityDelta, 0.3);
    assert.equal(summary.byMode.semanticConflict.contradiction, 1);

    // Timeout and missing-arm trials must NEVER be marked as passed
    assert.equal(
      summary.results.find((r) => r.caseId === "timeout-case")?.passed,
      false
    );
    assert.equal(
      summary.results.find((r) => r.caseId === "ab-missing-arm")?.comparable,
      false
    );

    // AbortSignal cancellation is never treated as passed
    const ac = new AbortController();
    ac.abort();
    const cancelled = await runEvalSuite([cases[0]!], provider, {
      signal: ac.signal
    });
    assert.equal(cancelled.results[0]?.status, "cancelled");
    assert.equal(cancelled.results[0]?.passed, false);

    // Model change makes cross-run comparison explicitly incomparable (SP-49)
    const otherModel = new MockEvalProvider({}, "mock-v2");
    const run2 = await runEvalSuite([cases[0]!], otherModel);
    const cmp = compareEvalRuns(summary, run2);
    assert.equal(cmp.comparable, false);
    assert.ok(cmp.reasons.length >= 2);
  });

  it("SP-47: imports external security/quality reports without falsely passing missing, malformed, or mismatched targets", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-sp47-"));
    try {
      // Missing report
      const missing = importExternalReport(path.join(tmp, "none.json"), "my-skill");
      assert.equal(missing.status, "missing");

      // Invalid JSON
      const badJson = path.join(tmp, "bad.json");
      fs.writeFileSync(badJson, "{oops", "utf8");
      assert.equal(importExternalReport(badJson, "my-skill").status, "invalid");

      // Target mismatch
      const mismatch = path.join(tmp, "mismatch.json");
      fs.writeFileSync(
        mismatch,
        JSON.stringify({ tool: "skill-inspector", version: "1.0.0", target: "other-skill", status: "pass" }),
        "utf8"
      );
      assert.equal(
        importExternalReport(mismatch, "my-skill").status,
        "target-mismatch"
      );

      // Valid pass matching target
      const valid = path.join(tmp, "valid.json");
      fs.writeFileSync(
        valid,
        JSON.stringify({ tool: "skill-inspector", version: "1.0.0", target: "my-skill", status: "pass", findingsCount: 0 }),
        "utf8"
      );
      assert.equal(importExternalReport(valid, "my-skill").status, "verified-pass");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("SP-48: blocks unauthorized, offline, and over-budget external calls with zero transport invocations", async () => {
    let calls = 0;
    const mockTransport = async () => {
      calls += 1;
      return "ok";
    };

    // Default guard is OFF
    const defaultGuard = new ModelProviderGuard();
    const rDefault = await defaultGuard.invokeGuarded(
      { provider: "openai", caseId: "c1", estimatedCostUsd: 0.01 },
      mockTransport
    );
    assert.equal(rDefault.sent, false);
    assert.equal(calls, 0);

    // Offline guard blocks even when enabled
    const offlineGuard = new ModelProviderGuard({
      enabled: true,
      offlineMode: true,
      provider: "openai",
      approvedCaseIds: ["c1"],
      dataScope: "synthetic-only",
      maxRounds: 5,
      maxCostUsd: 1.0
    });
    const rOffline = await offlineGuard.invokeGuarded(
      { provider: "openai", caseId: "c1", estimatedCostUsd: 0.01 },
      mockTransport
    );
    assert.equal(rOffline.sent, false);
    assert.equal(calls, 0);

    // Authorized guard allows within ceiling and blocks once budget exceeded
    const budgetGuard = new ModelProviderGuard({
      enabled: true,
      offlineMode: false,
      provider: "mock-remote",
      approvedCaseIds: ["c1", "c2"],
      dataScope: "synthetic-only",
      maxRounds: 2,
      maxCostUsd: 0.05
    });
    const r1 = await budgetGuard.invokeGuarded(
      { provider: "mock-remote", caseId: "c1", estimatedCostUsd: 0.03 },
      mockTransport
    );
    assert.equal(r1.sent, true);
    assert.equal(calls, 1);

    const r2 = await budgetGuard.invokeGuarded(
      { provider: "mock-remote", caseId: "c2", estimatedCostUsd: 0.03 },
      mockTransport
    );
    assert.equal(r2.sent, false);
    assert.match(r2.blockedReason ?? "", /Cost ceiling exceeded/);
    assert.equal(calls, 1);
  });
});
