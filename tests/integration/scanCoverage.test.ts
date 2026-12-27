import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, type TestContext } from "node:test";
import { runCli } from "../../src/cli/cli.js";
import {
  discoverTarget, inspectTarget, inspectTargetWithCache, validateAgainstSchema, validateConfigObject,
  type ScanReport
} from "../../src/index.js";

const schema = JSON.parse(fs.readFileSync("schemas/scan-report.schema.json", "utf8"));

function fixture(t: TestContext) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-coverage-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, "collection");
  fs.mkdirSync(root);
  function write(file: string, content: string) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  function skill(dir: string, extra = "", description = "整理每月營業報告與會議紀錄") {
    write(dir + "/SKILL.md", [
      "---", "name: " + path.basename(dir), "description: " + description, extra, "---", "Body."
    ].join("\n"));
  }
  return { root, write, skill, cacheFile: path.join(tmp, "cache.json"), snapshot: path.join(tmp, "base.json") };
}

function cli(...args: string[]) {
  let out = "";
  let err = "";
  const code = runCli(args, { stdout: s => { out += s; }, stderr: s => { err += s; } });
  return { code, out, err };
}

function report(command: string, target: string, expectedCode: number, ...flags: string[]) {
  const result = cli(command, target, "--format", "json", ...flags);
  assert.equal(result.code, expectedCode, result.err);
  assert.equal(result.err, "");
  const data = JSON.parse(result.out) as ScanReport;
  const validation = validateAgainstSchema(data, schema);
  assert.deepEqual(validation.errors, []);
  return data;
}

for (const description of ["整理每月營業報告與會議紀錄", "Prepare weekly invoices and summarize payments"]) {
  it("compares sibling descriptions from either scan root: " + description, t => {
    const { root, skill, cacheFile } = fixture(t);
    skill("skills/digest", "", description);
    skill("skills/recap", "", description);
    for (const dir of [path.join(root, "skills"), root]) {
      const conflicts = report("conflicts", dir, 0, "--cache", cacheFile);
      assert.deepEqual(conflicts.findings.map(f => f.ruleId), ["CONFLICT002"]);
      assert.equal(conflicts.outcome, "needs-review");
      assert.deepEqual(conflicts.summary.conflictPairs, { sameScope: 1, crossScope: 0 });
      assert.equal(conflicts.skills[0]?.scope, dir === root ? "skills" : ".");
      assert.deepEqual(report("scan", dir, 0, "--only", "CONFLICT002").findings, conflicts.findings);
      assert.match(cli("conflicts", dir, "--lang", "zh-TW").out, /同範圍 1 組，跨範圍 0 組/);
    }
    assert.equal(report("scan", root, 0, "--only", "REF001").summary.conflictPairs, undefined);
  });
}

it("distinguishes different platforms inferred from metadata in one collection", t => {
  const { root, skill } = fixture(t);
  skill("skills/digest", "model: example");
  skill("skills/recap", "alwaysApply: true");
  const data = report("conflicts", root, 0);
  assert.deepEqual(data.skills.map(s => s.platform), ["claude-code", "cursor"]);
  assert.deepEqual(data.summary.conflictPairs, { sameScope: 0, crossScope: 1 });
  assert.deepEqual(data.findings, []);
});

it("keeps host-specific paths from separate projects distinct under a common parent", t => {
  const { root, skill } = fixture(t);
  skill("packages/a/.claude/skills/report");
  skill("packages/b/.claude/skills/report");
  skill("packages/b/.cursor/skills/summary");
  const data = report("conflicts", root, 0);
  assert.deepEqual(data.findings.map(f => f.ruleId), ["CONFLICT003"]);
  assert.deepEqual(data.summary.conflictPairs, { sameScope: 0, crossScope: 3 });
  assert.deepEqual(data.skills.map(s => s.scope), [
    "packages/a/.claude/skills", "packages/b/.claude/skills", "packages/b/.cursor/skills"
  ]);
});

it("tracks nested repository boundaries without reading Git contents or using stale scopes", t => {
  const { root, skill, write, cacheFile } = fixture(t);
  skill("packages/a/digest");
  skill("packages/b/recap");
  const scan = () => inspectTargetWithCache(root, { mode: "scan", cacheFile });
  assert.deepEqual(scan().report.summary.conflictPairs, { sameScope: 1, crossScope: 0 });
  assert.equal(scan().cacheHit, true);
  write("packages/a/.git", "worktree marker");
  write("packages/b/.git/HEAD", "marker");
  const changed = scan();
  assert.equal(changed.cacheHit, false);
  assert.deepEqual(changed.report.summary.conflictPairs, { sameScope: 0, crossScope: 1 });
  assert.deepEqual(changed.report.findings, []);
  write("packages/b/.git/HEAD", "content changed");
  assert.equal(scan().cacheHit, true);
});

it("marks complete empty scans in both languages without changing the default exit code", t => {
  const { root } = fixture(t);
  for (const lang of ["en", "zh-TW"]) {
    const result = cli("scan", root, "--strict", "--lang", lang);
    assert.equal(result.code, 0);
    assert.match(result.out, /NO SKILLS/);
    assert.doesNotMatch(result.out, /PASS/);
  }
  const data = report("scan", root, 0);
  assert.equal(data.outcome, "empty");
  assert.equal(data.completeness, "complete");
  assert.deepEqual(data.findings, []);
  assert.equal(report("check", root, 1).findings[0]?.ruleId, "STRUCT001");
});

it("honors --fail-on-empty with a warm cache, a baseline and fail-on-new-only", t => {
  const { root, cacheFile, snapshot, skill } = fixture(t);
  const flags = ["--cache", cacheFile];
  const normal = report("scan", root, 0, ...flags, "--snapshot-out", snapshot);
  const guard = ["--fail-on-empty", "--baseline", snapshot, "--fail-on-new-only"];
  const blocked = report("scan", root, 2, ...flags, ...guard);
  assert.equal(blocked.outcome, "error");
  assert.equal(blocked.completeness, "failed");
  assert.deepEqual(blocked.discoveryErrors, [{ code: "no-skills", path: "collection" }]);
  assert.deepEqual(report("scan", root, 2, ...flags, ...guard), blocked);
  assert.deepEqual(report("scan", root, 0, ...flags), normal);
  skill("recap");
  assert.equal(report("scan", root, 0, ...flags, ...guard).outcome, "pass");
});

it("supports configured empty checks, validates the type and retains incomplete snapshots", t => {
  const { root, write, snapshot } = fixture(t);
  assert.throws(() => validateConfigObject({ failOnEmpty: "false" }, "test.json"), /failOnEmpty/);
  write(".skillpeelrc.json", JSON.stringify({ failOnEmpty: true }));
  assert.equal(report("conflicts", root, 2).discoveryErrors?.[0]?.code, "no-skills");
  const saved = cli("snapshot", root, "--snapshot-out", snapshot);
  assert.equal(saved.code, 2);
  assert.equal(JSON.parse(saved.out).completeness, "failed");
  assert.deepEqual(JSON.parse(fs.readFileSync(snapshot, "utf8")), JSON.parse(saved.out));
  assert.equal(cli("scan", root, "--baseline", snapshot).code, 2);
  write(".skillpeelrc.json", JSON.stringify({ failOnEmpty: false }));
  assert.equal(report("scan", root, 0).outcome, "empty");
  assert.equal(report("scan", root, 2, "--fail-on-empty").outcome, "error");
});

it("reports distinct target failures even when two missing paths use the same cache", t => {
  const { root, cacheFile, write } = fixture(t);
  write("wrong.txt", "Not a skill entry.");
  for (const file of ["first", "second", "wrong.txt"]) {
    const target = path.join(root, file);
    const data = report("scan", target, 2, "--cache", cacheFile, "--fail-on-empty");
    const code = file === "wrong.txt" ? "invalid-target" : "missing-target";
    assert.deepEqual(data.discoveryErrors, [{ code, path: file }]);
    assert.equal(data.target, file);
    assert.ok(!JSON.stringify(data).includes(root));
    assert.deepEqual(data, JSON.parse(JSON.stringify(inspectTarget(target, {
      mode: "scan", config: { failOnEmpty: true }
    }))));
  }
});

it("counts a broken entry link once and explains the incomplete scan without raw errors", t => {
  const { root } = fixture(t);
  fs.symlinkSync("missing.md", path.join(root, "SKILL.md"));
  const data = report("scan", root, 2, "--fail-on-empty");
  assert.equal(data.outcome, "incomplete");
  assert.equal(data.summary.skippedCount, 1);
  assert.deepEqual(data.skipped.map(s => s.reason), ["broken-symlink"]);
  for (const format of ["terminal", "json", "html", "sarif"]) {
    const result = cli("scan", root, "--format", format);
    assert.equal(result.code, 2);
    assert.ok(!result.out.includes(root));
    assert.doesNotMatch(result.out, /ENOENT|no-skills|NO SKILLS/);
    assert.match(result.out, /SKILL\.md/);
  }
});

it("keeps host collections together when one skill has a shared frontmatter field", t => {
  const { root, skill } = fixture(t);
  for (const [folder, platform] of [
    [".codex", "codex"], [".agents", "codex"], [".claude", "claude-code"],
    [".cursor", "cursor"], [".agent", "antigravity"], [".gemini/config", "antigravity"]
  ] as const) {
    const collection = folder + "/skills";
    skill(collection + "/digest", "allowed-tools: Read");
    skill(collection + "/recap");
    for (const target of [folder, collection]) {
      const data = report("conflicts", path.join(root, target), 0);
      assert.deepEqual(data.skills.map(s => s.platform), [platform, platform]);
      assert.deepEqual(data.findings.map(f => f.ruleId), ["CONFLICT002"]);
    }
  }
  const combined = report("conflicts", root, 0);
  assert.deepEqual(combined.summary.conflictPairs, { sameScope: 6, crossScope: 60 });
  assert.equal(combined.findings.filter(f => f.ruleId === "CONFLICT002").length, 6);
  skill(".agents/skills/topic/skills/one", "allowed-tools: Read");
  skill(".agents/skills/topic/skills/two");
  const nested = report("conflicts", path.join(root, ".agents/skills/topic/skills"), 0);
  assert.deepEqual(nested.skills.map(s => s.platform), ["codex", "codex"]);
  assert.deepEqual(nested.findings.map(f => f.ruleId), ["CONFLICT002"]);
});

for (const prefix of ["", "digest/"]) {
  it("distinguishes an inaccessible link target from a missing one in " + (prefix || "collection"), t => {
    if (process.platform === "win32" || process.getuid?.() === 0) {
      return t.skip("Requires unprivileged POSIX permission checks");
    }
    const { root, skill, cacheFile } = fixture(t);
    skill("digest");
    const hidden = path.join(root, prefix, "node_modules", "hidden");
    fs.mkdirSync(hidden, { recursive: true });
    const link = path.join(root, prefix, "link");
    fs.symlinkSync(path.join(hidden, "missing"), link);
    const run = (code: number) => report("scan", root, code, "--cache", cacheFile);
    assert.equal(run(0).skipped[0]?.reason, "broken-symlink");
    fs.chmodSync(hidden, 0o000);
    try {
      const denied = run(2);
      assert.equal(denied.outcome, "incomplete");
      assert.equal(denied.skipped[0]?.reason, "unreadable");
      const sarif = cli("scan", root, "--cache", cacheFile, "--format", "sarif");
      assert.equal(sarif.code, 2);
      assert.equal(JSON.parse(sarif.out).runs[0].invocations[0].executionSuccessful, false);
      assert.ok(!sarif.out.includes(root));
    } finally {
      fs.chmodSync(hidden, 0o700);
    }
    assert.equal(run(0).completeness, "complete");
  });
}

it("keeps the Git worktree marker out of skill resources and both cached and fresh reports", t => {
  const { root, skill, write, cacheFile } = fixture(t);
  skill("digest");
  write("digest/.git", "worktree metadata");
  const plain = report("scan", root, 0);
  assert.equal(plain.skills[0]?.resourceCount, 0);
  assert.deepEqual(report("scan", root, 0, "--cache", cacheFile), plain);
  write("digest/.git", "new metadata");
  assert.deepEqual(report("scan", root, 0, "--cache", cacheFile), report("scan", root, 0));
});

it("retains ordinary files that share an ignored directory name", t => {
  const { root, write, cacheFile } = fixture(t);
  write("digest/SKILL.md", "---\nname: digest\ndescription: Read the local report.\n---\n[data](node_modules)");
  write("digest/node_modules", "data");
  const flags = ["--cache", cacheFile, "--only", "REF001"];
  assert.deepEqual(report("scan", root, 0, ...flags).findings, []);
  fs.unlinkSync(path.join(root, "digest/node_modules"));
  assert.equal(report("scan", root, 1, ...flags).findings[0]?.ruleId, "REF001");
  write("digest/references", "data");
  const discovery = discoverTarget(root, { mode: "scan", ignoredDirs: new Set(["references"]) });
  assert.deepEqual(discovery.skills[0]?.resources.map(f => f.skillRelativePath), ["references"]);
});

it("rejects a failed empty baseline before a snapshot can report success or replace an output", t => {
  const { root, snapshot, skill } = fixture(t);
  assert.equal(cli("snapshot", root, "--fail-on-empty", "--snapshot-out", snapshot).code, 2);
  skill("digest");
  const output = snapshot + ".out";
  fs.writeFileSync(output, "preserve");
  const result = cli("snapshot", root, "--baseline", snapshot, "--fail-on-new-only", "--snapshot-out", output);
  assert.equal(result.code, 2);
  assert.match(result.err, /incomplete/i);
  assert.equal(fs.readFileSync(output, "utf8"), "preserve");
  assert.equal(cli("snapshot", root, "--snapshot-out", output).code, 0);
  assert.equal(JSON.parse(fs.readFileSync(output, "utf8")).outcome, "pass");
});

it("matches a duplicate across scope label changes without conflating a rename or a new pair", t => {
  const { root, write, snapshot } = fixture(t);
  const entry = (name: string) => "---\nname: " + name + "\ndescription: Generate monthly reports.\n---\n";
  for (const id of ["left", "right"]) write("repo/skills/" + id + "/SKILL.md", entry("report"));
  const save = (file: string) => {
    const result = cli("snapshot", root, "--only", "CONFLICT001", "--snapshot-out", file);
    assert.equal(result.code, 0);
    return JSON.parse(result.out);
  };
  const old = save(snapshot);
  assert.equal(old.findings.length, 1);
  old.findings[0].meta.scope = "repo";
  old.findings[0].message = old.findings[0].message.replace("repo/skills", "repo");
  old.findings[0].fingerprint = "previous-scope-label";
  fs.writeFileSync(snapshot, JSON.stringify(old));
  function compare() {
    save(snapshot + ".current");
    const diff = JSON.parse(cli("diff", snapshot, snapshot + ".current", "--format", "json").out);
    return [diff.persisting.length, diff.added.length, diff.resolved.length];
  }
  assert.deepEqual(compare(), [1, 0, 0]);
  write("repo/skills/third/SKILL.md", entry("report"));
  assert.deepEqual(compare(), [1, 2, 0]);
  for (const id of ["left", "right"]) write("repo/skills/" + id + "/SKILL.md", entry("invoice"));
  assert.deepEqual(compare(), [0, 1, 1]);
});
