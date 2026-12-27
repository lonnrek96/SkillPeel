import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../../src/cli/cli.js";
import {
  buildSkillHubContractEnvelope,
  createSnapshot,
  diffSnapshots,
  discoverSkillHubRegistry,
  discoverTarget,
  evaluateAgainstBaseline,
  formatHtmlReport,
  formatSarifReport,
  IncompatibleContractError,
  inspectTarget,
  inspectTargetWithCache,
  InvalidSnapshotError,
  parseSkillHubContractEnvelope,
  parseSnapshot,
  RuleEngine,
  getDefaultRules,
  validateSarifLog,
  EXIT_INCOMPLETE_OR_ERROR,
  EXIT_NEEDS_FIX,
  EXIT_PASS
} from "../../src/index.js";

function withFiles(
  files: Record<string, string>,
  fn: (dir: string) => void
): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-v03-"));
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

function invoke(argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = runCli(argv, {
    stdout: (s) => (stdout += s),
    stderr: (s) => (stderr += s)
  });
  return { code, stdout, stderr };
}

describe("v0.3 (SP-26..SP-38): fingerprints, snapshots, baselines, diffs, cache, HTML/SARIF, CI gate, SkillHub contract", () => {
  it("SP-26: preserves fingerprints across blank-line insertions while distinguishing two issues in one file", () => {
    withFiles(
      {
        "alpha/SKILL.md": [
          "---",
          "name: alpha",
          "description: Fingerprint stability check skill.",
          "---",
          "See [one](missing-a.md) and [two](missing-b.md).",
          "Also [again](missing-a.md)."
        ].join("\n") + "\n"
      },
      (dir) => {
        const before = inspectTarget(dir, { mode: "scan" });
        const fpsBefore = before.findings
          .filter((f) => f.ruleId === "REF001")
          .map((f) => f.fingerprint);
        assert.equal(fpsBefore.length, 3);
        assert.equal(new Set(fpsBefore).size, 3);

        // Insert 3 blank lines above the links
        fs.writeFileSync(
          path.join(dir, "alpha", "SKILL.md"),
          [
            "---",
            "name: alpha",
            "description: Fingerprint stability check skill.",
            "---",
            "",
            "",
            "",
            "See [one](missing-a.md) and [two](missing-b.md).",
            "Also [again](missing-a.md)."
          ].join("\n") + "\n",
          "utf8"
        );

        const after = inspectTarget(dir, { mode: "scan" });
        const fpsAfter = after.findings
          .filter((f) => f.ruleId === "REF001")
          .map((f) => f.fingerprint);
        assert.deepEqual(fpsAfter, fpsBefore);
      }
    );
  });

  it("SP-27..SP-29 & SP-33: handles snapshots, baselines, incomparable diffs, and CI fail-on-new-only gate", () => {
    withFiles(
      {
        "alpha/SKILL.md": [
          "---",
          "name: alpha",
          "description: Baseline and diff test skill.",
          "---",
          "See [old missing](old.md)."
        ].join("\n") + "\n"
      },
      (dir) => {
        const snapPath = path.join(dir, "baseline.json");
        const snapRes = invoke(["snapshot", dir, "--snapshot-out", snapPath]);
        assert.equal(snapRes.code, EXIT_NEEDS_FIX);
        assert.ok(fs.existsSync(snapPath));

        // Corrupted snapshot throws clear error
        assert.throws(() => parseSnapshot("{not-json"), InvalidSnapshotError);

        // Existing defect passes with --fail-on-new-only
        const gateExisting = invoke([
          "scan",
          dir,
          "--baseline",
          snapPath,
          "--fail-on-new-only"
        ]);
        assert.equal(gateExisting.code, EXIT_PASS);

        // Missing baseline never silently passes (exit 2)
        const gateMissing = invoke([
          "scan",
          dir,
          "--baseline",
          path.join(dir, "no-baseline.json"),
          "--fail-on-new-only"
        ]);
        assert.equal(gateMissing.code, EXIT_INCOMPLETE_OR_ERROR);

        // Add a brand-new broken reference -> blocks CI (exit 1)
        fs.writeFileSync(
          path.join(dir, "alpha", "SKILL.md"),
          [
            "---",
            "name: alpha",
            "description: Baseline and diff test skill.",
            "---",
            "See [old missing](old.md).",
            "See [brand new missing](new-broken.md)."
          ].join("\n") + "\n",
          "utf8"
        );
        const gateNew = invoke([
          "scan",
          dir,
          "--baseline",
          snapPath,
          "--fail-on-new-only"
        ]);
        assert.equal(gateNew.code, EXIT_NEEDS_FIX);

        // Disabling REF001 must classify prior REF001 as incomparable, NEVER resolved!
        const beforeSnap = parseSnapshot(fs.readFileSync(snapPath, "utf8"));
        const disabledReport = inspectTarget(dir, {
          mode: "scan",
          config: { rules: { REF001: false } }
        });
        const enabledIds = getDefaultRules()
          .map((r) => r.id)
          .filter((id) => id !== "REF001");
        const afterSnap = createSnapshot(
          disabledReport,
          enabledIds,
          discoverTarget(dir, { mode: "scan" })
        );
        const diff = diffSnapshots(beforeSnap, afterSnap);
        assert.equal(diff.resolved.length, 0);
        assert.ok(
          diff.incomparable.some((item) => item.reason === "rule-disabled")
        );

        // Incomplete baseline rejected
        const incompleteSnap = { ...beforeSnap, completeness: "incomplete" as const };
        const evalInc = evaluateAgainstBaseline(incompleteSnap, afterSnap);
        assert.equal(evalInc.status, "incomplete-baseline");
      }
    );
  });

  it("SP-30: incremental cache matches full scan and invalidates on edits, config changes, or corruption", () => {
    withFiles(
      {
        "alpha/SKILL.md":
          "---\nname: alpha\ndescription: Incremental cache test skill.\n---\nSee [guide](guide.md).\n",
        "alpha/guide.md": "Guide content.\n"
      },
      (dir) => {
        const cacheFile = path.join(dir, ".skillpeel-cache.json");
        const first = inspectTargetWithCache(dir, { mode: "scan", cacheFile });
        assert.equal(first.cacheHit, false);

        const second = inspectTargetWithCache(dir, { mode: "scan", cacheFile });
        assert.equal(second.cacheHit, true);
        assert.deepEqual(second.report, first.report);

        // Corrupt cache -> rebuilds cleanly
        fs.writeFileSync(cacheFile, "{broken-cache", "utf8");
        const rebuilt = inspectTargetWithCache(dir, { mode: "scan", cacheFile });
        assert.equal(rebuilt.cacheHit, false);
        assert.equal(rebuilt.rebuiltCache, true);

        // Modify linked doc to add broken ref -> invalidates and matches fresh full scan
        fs.writeFileSync(
          path.join(dir, "alpha", "guide.md"),
          "Now references [gone](nowhere.md).\n",
          "utf8"
        );
        const afterEdit = inspectTargetWithCache(dir, { mode: "scan", cacheFile });
        const freshFull = inspectTarget(dir, { mode: "scan" });
        assert.equal(afterEdit.cacheHit, false);
        assert.deepEqual(afterEdit.report, freshFull);
        assert.equal(afterEdit.report.findings.filter((f) => f.ruleId === "REF001").length, 1);
      }
    );
  });

  it("SP-31 & SP-32: escapes untrusted text in offline HTML and emits valid SARIF 2.1.0", () => {
    withFiles(
      {
        "xss-skill/SKILL.md":
          "---\nname: xss-skill\ndescription: Test XSS escaping and SARIF output.\n---\nSee [bad](<script>alert(1)</script>.md).\n"
      },
      (dir) => {
        const report = inspectTarget(dir, { mode: "scan" });
        const html = formatHtmlReport(report);
        assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
        assert.equal(html.includes("<script>alert(1)</script>"), false);

        const sarifText = formatSarifReport(report);
        const sarif = JSON.parse(sarifText) as {
          runs: Array<{ results: Array<{ partialFingerprints?: Record<string, string> }> }>;
        };
        const validation = validateSarifLog(sarif);
        assert.equal(validation.valid, true, validation.errors.join("; "));
        assert.equal(sarif.runs[0]?.results.length, report.findings.length);
        assert.ok(
          sarif.runs[0]?.results[0]?.partialFingerprints?.primaryLocationLineHash
        );
      }
    );
  });

  it("SP-35 & SP-36: reads versioned SkillHub registry layout independently and enforces versioned contract", () => {
    withFiles(
      {
        "core/lint-helper/0.2.0/skill.md":
          "---\nname: lint-helper\ndescription: SkillHub versioned skill fixture.\n---\nSee [ref](ref.md).\n",
        "core/lint-helper/0.2.0/ref.md": "Ref doc.\n"
      },
      (dir) => {
        const sh = discoverSkillHubRegistry(dir);
        assert.equal(sh.entries.length, 1);
        assert.equal(sh.entries[0]?.category, "core");
        assert.equal(sh.entries[0]?.name, "lint-helper");
        assert.equal(sh.entries[0]?.version, "0.2.0");

        const engine = new RuleEngine(getDefaultRules());
        const report = engine.run(sh.discovery);
        const envelope = buildSkillHubContractEnvelope(report);
        const decoded = parseSkillHubContractEnvelope(JSON.stringify(envelope));
        assert.equal(decoded.contractVersion, "1.0.0");
        assert.equal(decoded.report.summary.skillsTotal, 1);

        // Incompatible major version raises clear error
        const badMajor = JSON.stringify({ ...envelope, contractVersion: "2.0.0" });
        assert.throws(
          () => parseSkillHubContractEnvelope(badMajor),
          IncompatibleContractError
        );
      }
    );
  });
});
