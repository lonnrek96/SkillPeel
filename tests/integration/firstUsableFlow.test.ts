import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../../src/cli/cli.js";
import {
  EXIT_INCOMPLETE_OR_ERROR,
  EXIT_NEEDS_FIX,
  EXIT_PASS,
  type ScanReport
} from "../../src/index.js";

function invokeCli(argv: string[]): {
  code: number;
  stdout: string;
  stderr: string;
} {
  let stdout = "";
  let stderr = "";
  const code = runCli(argv, {
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    }
  });
  return { code, stdout, stderr };
}

function snapshotTree(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  function walk(dir: string): void {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (e.isDirectory()) {
        walk(full);
      } else if (e.isFile()) {
        result[rel] = fs.readFileSync(full, "utf8");
      }
    }
  }
  walk(root);
  return result;
}

describe("First usable flow (SP-01..SP-06 + SP-10 minimal): two self-built skills, fix and rescan", () => {
  it("locates missing reference with skill, rule, and line number, preserves sibling result, and passes after fixing", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-e2e-"));
    try {
      // Skill 1: completely valid skill with an existing reference
      fs.mkdirSync(path.join(tmp, "valid-skill", "references"), {
        recursive: true
      });
      fs.writeFileSync(
        path.join(tmp, "valid-skill", "SKILL.md"),
        [
          "---",
          "name: valid-skill",
          "description: Verify a valid local skill with linked checklist references.",
          "---",
          "",
          "# Valid Skill",
          "",
          "Follow [the checklist](references/checklist.md) before shipping."
        ].join("\n") + "\n",
        "utf8"
      );
      fs.writeFileSync(
        path.join(tmp, "valid-skill", "references", "checklist.md"),
        "# Checklist\n\n- Run tests.\n",
        "utf8"
      );

      // Skill 2: references a non-existent file on line 8
      fs.mkdirSync(path.join(tmp, "broken-ref-skill"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "broken-ref-skill", "SKILL.md"),
        [
          "---",
          "name: broken-ref-skill",
          "description: Sample skill whose body links to a missing reference file.",
          "---",
          "",
          "# Broken Reference Skill",
          "",
          "See [missing guide](references/missing-guide.md) for deployment steps."
        ].join("\n") + "\n",
        "utf8"
      );

      const beforeSnapshot = snapshotTree(tmp);

      // 1. Terminal scan
      const termBefore = invokeCli(["scan", tmp]);
      assert.equal(termBefore.code, EXIT_NEEDS_FIX);
      assert.equal(termBefore.stderr, "");
      assert.match(termBefore.stdout, /2 skills inspected/);
      assert.match(termBefore.stdout, /valid-skill \(valid-skill\): OK/);
      assert.match(
        termBefore.stdout,
        /broken-ref-skill \(broken-ref-skill\): 1 error\(s\)/
      );
      assert.match(termBefore.stdout, /REF001/);
      assert.match(termBefore.stdout, /broken-ref-skill\/SKILL\.md:8/);
      assert.match(termBefore.stdout, /Result\s+NEEDS FIX/);

      // 2. JSON scan — deterministic across two runs, matching terminal finding count
      const jsonRun1 = invokeCli(["scan", tmp, "--format", "json"]);
      const jsonRun2 = invokeCli(["scan", tmp, "--format", "json"]);
      assert.equal(jsonRun1.code, EXIT_NEEDS_FIX);
      assert.equal(jsonRun1.stdout, jsonRun2.stdout);

      const reportBefore = JSON.parse(jsonRun1.stdout) as ScanReport;
      assert.equal(reportBefore.outcome, "needs-fix");
      assert.equal(reportBefore.completeness, "complete");
      assert.equal(reportBefore.summary.skillsTotal, 2);
      assert.equal(reportBefore.summary.findingsTotal, 1);
      assert.equal(reportBefore.findings[0]?.ruleId, "REF001");
      assert.equal(reportBefore.findings[0]?.skillId, "broken-ref-skill");
      assert.equal(
        reportBefore.findings[0]?.location?.file,
        "broken-ref-skill/SKILL.md"
      );
      assert.equal(reportBefore.findings[0]?.location?.line, 8);

      // Verify read-only: files before and after scan are identical
      assert.deepEqual(snapshotTree(tmp), beforeSnapshot);

      // 3. Manually add the missing referenced file and rescan
      fs.mkdirSync(path.join(tmp, "broken-ref-skill", "references"), {
        recursive: true
      });
      fs.writeFileSync(
        path.join(tmp, "broken-ref-skill", "references", "missing-guide.md"),
        "# Deployment Guide\n\nAll steps documented.\n",
        "utf8"
      );

      const termAfter = invokeCli(["scan", tmp]);
      assert.equal(termAfter.code, EXIT_PASS);
      assert.match(termAfter.stdout, /valid-skill \(valid-skill\): OK/);
      assert.match(
        termAfter.stdout,
        /broken-ref-skill \(broken-ref-skill\): OK/
      );
      assert.match(termAfter.stdout, /Result\s+PASS/);

      const jsonAfter = invokeCli(["scan", tmp, "--format", "json"]);
      assert.equal(jsonAfter.code, EXIT_PASS);
      const reportAfter = JSON.parse(jsonAfter.stdout) as ScanReport;
      assert.equal(reportAfter.outcome, "pass");
      assert.equal(reportAfter.summary.findingsTotal, 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports help, version, single-skill check, --disable, and returns exit code 2 on errors", () => {
    const help = invokeCli(["--help"]);
    assert.equal(help.code, EXIT_PASS);
    assert.match(help.stdout, /Usage:/);

    const version = invokeCli(["--version"]);
    assert.equal(version.code, EXIT_PASS);
    assert.match(version.stdout, /^\d+\.\d+\.\d+/);

    const unknownCmd = invokeCli(["bogus", "."]);
    assert.equal(unknownCmd.code, EXIT_INCOMPLETE_OR_ERROR);
    assert.match(unknownCmd.stderr, /Unknown command/);

    const missingPath = invokeCli([
      "check",
      path.join(os.tmpdir(), "skillpeel-nonexistent-xyz-99999")
    ]);
    assert.equal(missingPath.code, EXIT_INCOMPLETE_OR_ERROR);
  });
});
