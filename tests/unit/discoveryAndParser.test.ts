import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  discoverTarget,
  exitCodeForReport,
  inspectTarget,
  parseSkillDocument,
  EXIT_INCOMPLETE_OR_ERROR
} from "../../src/index.js";

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-test-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  }
}

describe("SP-02 & SP-03: discovery, parser, and unified model", () => {
  it("distinguishes single skill, collection, empty dir, missing target, and missing SKILL.md", () => {
    withTempDir((tmp) => {
      const single = path.join(tmp, "single");
      writeFiles(single, {
        "SKILL.md": "---\nname: single\ndescription: Inspect a single skill directory cleanly.\n---\nBody.\n"
      });
      const dSingle = discoverTarget(single, { mode: "scan" });
      assert.equal(dSingle.kind, "single-skill");
      assert.equal(dSingle.skills.length, 1);
      assert.equal(dSingle.skills[0]?.id, "single");

      const directFile = discoverTarget(path.join(single, "SKILL.md"), {
        mode: "check"
      });
      assert.equal(directFile.kind, "single-skill");
      assert.equal(directFile.skills.length, 1);

      const empty = path.join(tmp, "empty");
      fs.mkdirSync(empty);
      const dEmpty = discoverTarget(empty, { mode: "scan" });
      assert.equal(dEmpty.kind, "empty");
      assert.equal(dEmpty.skills.length, 0);

      const dCheckMissing = discoverTarget(empty, { mode: "check" });
      assert.equal(dCheckMissing.kind, "single-skill");
      assert.equal(dCheckMissing.skills[0]?.parseStatus, "missing-entry");

      const dMissingTarget = discoverTarget(path.join(tmp, "does-not-exist"), {
        mode: "scan"
      });
      assert.equal(dMissingTarget.kind, "missing-target");
      assert.equal(dMissingTarget.errors.length, 1);
    });
  });

  it("skips symlinks outside scan root and terminates directory symlink cycles", () => {
    withTempDir((tmp) => {
      const outside = path.join(tmp, "outside");
      const root = path.join(tmp, "skills");
      writeFiles(outside, {
        "secret.md": "should never be read\n"
      });
      writeFiles(root, {
        "alpha/SKILL.md":
          "---\nname: alpha\ndescription: Alpha skill with symlink safety checks.\n---\nSee [guide](guide.md).\n",
        "alpha/guide.md": "Local guide.\n"
      });

      fs.symlinkSync(outside, path.join(root, "escape-dir"));
      fs.symlinkSync(
        path.join(outside, "secret.md"),
        path.join(root, "alpha", "escape-file.md")
      );
      fs.symlinkSync(
        path.join(root, "alpha"),
        path.join(root, "alpha", "loop-dir")
      );
      fs.symlinkSync(
        path.join(root, "no-such-file.md"),
        path.join(root, "alpha", "broken.md")
      );

      const discovery = discoverTarget(root, { mode: "scan" });
      assert.equal(discovery.kind, "skill-collection");
      assert.equal(discovery.skills.length, 1);

      const reasons = new Set(discovery.skipped.map((s) => s.reason));
      assert.ok(reasons.has("symlink-outside-root"));
      assert.ok(reasons.has("symlink-cycle"));
      assert.ok(reasons.has("broken-symlink"));

      const resourcePaths = discovery.skills[0]!.resources.map(
        (r) => r.relativePath
      );
      assert.ok(!resourcePaths.some((p) => p.includes("secret.md")));
    });
  });

  it("handles unreadable files without crashing and marks scan incomplete", () => {
    if (process.platform === "win32" || process.getuid?.() === 0) {
      return;
    }
    withTempDir((tmp) => {
      const skillDir = path.join(tmp, "locked");
      const entry = path.join(skillDir, "SKILL.md");
      writeFiles(tmp, {
        "locked/SKILL.md":
          "---\nname: locked\ndescription: Unreadable test skill.\n---\nHi.\n"
      });
      fs.chmodSync(entry, 0o000);
      try {
        const report = inspectTarget(tmp, { mode: "scan" });
        assert.equal(report.completeness, "incomplete");
        assert.equal(report.outcome, "incomplete");
        assert.equal(exitCodeForReport(report), EXIT_INCOMPLETE_OR_ERROR);
        assert.equal(report.skills[0]?.parseStatus, "unreadable");
      } finally {
        fs.chmodSync(entry, 0o644);
      }
    });
  });

  it("locates exact line numbers across Chinese/English text, CRLF, LF, and UTF-8 BOM", () => {
    const crlfDoc =
      "\uFEFF---\r\n" +
      "name: zh-skill\r\n" +
      "description: 產生中文與 English 混合報表。\r\n" +
      "---\r\n" +
      "\r\n" +
      "請先閱讀 [設定說明](docs/setup.md)。\r\n" +
      "以及 [缺少檔案](docs/missing.md)。\r\n";

    const parsed = parseSkillDocument({
      id: "zh-skill",
      dirName: "zh-skill",
      rootRelativePath: "zh-skill",
      entryFile: "zh-skill/SKILL.md",
      content: crlfDoc
    });

    assert.equal(parsed.parseStatus, "ok");
    assert.equal(parsed.lineEnding, "crlf");
    assert.equal(parsed.frontmatter.fields["name"]?.location.line, 2);
    assert.equal(parsed.frontmatter.fields["description"]?.location.line, 3);
    assert.equal(parsed.references.length, 2);
    assert.equal(parsed.references[0]?.location.line, 6);
    assert.equal(parsed.references[0]?.rawTarget, "docs/setup.md");
    assert.equal(parsed.references[1]?.location.line, 7);
    assert.equal(parsed.references[1]?.rawTarget, "docs/missing.md");
  });

  it("preserves parse failure reason without dropping sibling skills", () => {
    withTempDir((tmp) => {
      writeFiles(tmp, {
        "broken-yaml/SKILL.md":
          "---\nname: broken-yaml\ndescription: [unclosed\n---\nBody.\n",
        "good-skill/SKILL.md":
          "---\nname: good-skill\ndescription: Valid skill that stays inspectable alongside broken siblings.\n---\nBody.\n"
      });

      const report = inspectTarget(tmp, { mode: "scan" });
      assert.equal(report.summary.skillsTotal, 2);
      assert.equal(report.skills.length, 2);

      const broken = report.skills.find((s) => s.id === "broken-yaml");
      const good = report.skills.find((s) => s.id === "good-skill");
      assert.equal(broken?.parseStatus, "invalid-frontmatter");
      assert.equal(good?.parseStatus, "ok");
      assert.equal(good?.errorCount, 0);

      // Should report STRUCT002 for invalid YAML and NOT emit spurious STRUCT003/STRUCT004
      const brokenRuleIds = report.findings
        .filter((f) => f.skillId === "broken-yaml")
        .map((f) => f.ruleId);
      assert.deepEqual(brokenRuleIds, ["STRUCT002"]);
    });
  });
});
