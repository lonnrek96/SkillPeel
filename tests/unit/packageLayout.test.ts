import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import {
  discoverSkillHubRegistry, getDefaultRules, inspectTarget,
  inspectTargetWithCache, RuleEngine, type ScanReport
} from "../../src/index.js";

function workspace(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "peel-layout-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(relative: string, content: string) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
    return full;
  }
  return { root, write };
}

function document(name: string, body = "Create a sample report.") {
  return `---\nname: ${name}\ndescription: Generate a sample report.\n---\n${body}\n`;
}

function blocking(report: ScanReport) {
  assert.equal(report.completeness, "complete");
  assert.deepEqual(report.ruleErrors, []);
  return report.findings.filter(f => f.severity === "P1").map(f => f.ruleId);
}

describe("Package layouts and local directory references", () => {
  it("checks a versioned source by package name in single, file and collection scans", t => {
    const { root, write } = workspace(t);
    const entry = write("packages/report/1.2.3/SKILL.md", document("report"));
    for (const target of [entry, path.dirname(entry), root]) {
      const report = inspectTarget(target, { mode: target === root ? "scan" : "check" });
      assert.equal(report.skills.length, 1);
      assert.deepEqual(blocking(report), []);
    }
    write("packages/other/1.2.3/SKILL.md", document("report"));
    write("packages/report/01.2.3/SKILL.md", document("report"));
    write("packages/report/latest/SKILL.md", document("report"));
    write("packages/report/2.0.0/SKILL.md", document("Report"));
    const report = inspectTarget(root, { mode: "scan" });
    assert.equal(blocking(report).length, 5);
    assert.equal(report.findings.filter(f => f.ruleId === "STRUCT005").length, 4);
    assert.equal(report.findings.filter(f => f.ruleId === "STRUCT003").length, 1);
  });

  it("resolves exact directory links without treating child files as linked or loading their links", t => {
    const { root, write } = workspace(t);
    write("report/SKILL.md", document("report",
      "[guide](docs/guide.md) [folder](assets) [empty](empty/) [root](./)"));
    write("report/docs/guide.md", "[folder](../assets/sub/) [empty](../empty)");
    write("report/assets/sub/untouched.md", "[broken](gone.md)");
    fs.mkdirSync(path.join(root, "report/empty"));
    const report = inspectTarget(root, { mode: "scan" });
    assert.deepEqual(blocking(report), []);
    assert.equal(report.skills[0]?.resourceCount, 2);
    assert.deepEqual(report.findings.filter(f => f.ruleId === "REF002").map(f => f.location?.file),
      ["report/assets/sub/untouched.md"]);
  });

  it("keeps missing directories, file-as-directory, case mismatch and escaping links distinct", t => {
    const { root, write } = workspace(t);
    write("report/SKILL.md", document("report",
      "[gone](gone/) [file](note.txt/) [dot](note.txt/.) [case](Docs/) [sibling](../other/) [similar](doc/)"));
    write("report/note.txt", "text");
    write("report/docs/file.txt", "text");
    write("other/SKILL.md", document("other"));
    const report = inspectTarget(root, { mode: "scan" });
    assert.deepEqual(blocking(report).sort(), ["REF001", "REF001", "REF001", "REF001", "REF006"]);
    assert.deepEqual(report.findings.filter(f => f.ruleId === "REF003").map(f => f.meta?.actualPath),
      ["report/docs"]);
  });

  it("uses discovered directories for the registry adapter too", t => {
    const { root, write } = workspace(t);
    write("group/report/1.0.0/skill.md", document("report", "[dir](assets/) [missing](missing/)"));
    fs.mkdirSync(path.join(root, "group/report/1.0.0/assets"));
    const { discovery } = discoverSkillHubRegistry(root);
    const report = new RuleEngine(getDefaultRules()).run(discovery);
    assert.deepEqual(blocking(report), ["REF001"]);
    assert.equal(report.findings.find(f => f.ruleId === "REF001")?.meta?.rawTarget, "missing/");
  });

  it("invalidates cached results for empty directories and identical files in different packages", t => {
    const { root, write } = workspace(t);
    const text = document("report", "[folder](empty/)");
    const first = path.dirname(write("report/1.0.0/SKILL.md", text));
    const second = path.dirname(write("other/1.0.0/SKILL.md", text));
    const check = (dir: string) => inspectTargetWithCache(dir,
      { mode: "check", cacheFile: path.join(root, "cache.json") });
    assert.deepEqual(blocking(check(first).report), ["REF001"]);
    assert.equal(check(first).cacheHit, true);
    fs.mkdirSync(path.join(first, "empty"));
    assert.deepEqual(blocking(check(first).report), []);
    fs.rmdirSync(path.join(first, "empty"));
    assert.deepEqual(blocking(check(first).report), ["REF001"]);
    assert.deepEqual(blocking(check(second).report).sort(), ["REF001", "STRUCT005"]);
  });
});

describe("SkillHub sidecar metadata", () => {
  const metadata = {
    name: "report", description: "Produce a monthly report.",
    entry: "skill.md", version: "1.2.3"
  };
  function scan(root: string) {
    const { discovery } = discoverSkillHubRegistry(root);
    return new RuleEngine(getDefaultRules()).run(discovery);
  }

  it("uses version-matched skill.json without shifting body locations or exposing unrelated fields", t => {
    const { root, write } = workspace(t);
    const prefix = "group/report/1.2.3/";
    write(prefix + "skill.md", "[guide](missing.md)");
    write(prefix + "skill.json", JSON.stringify({ ...metadata, privateNote: "DO_NOT_REPORT" }));
    const report = scan(root);
    assert.deepEqual(blocking(report), ["REF001"]);
    assert.equal(report.skills[0]?.name, "report");
    assert.equal(report.findings[0]?.location?.line, 1);
    assert.ok(!report.findings.some(f => f.ruleId === "REF002"));
    write(prefix + "skill.json", JSON.stringify({ ...metadata, name: "other", privateNote: "DO_NOT_REPORT" }));
    const mismatch = scan(root);
    const finding = mismatch.findings.find(f => f.ruleId === "STRUCT005");
    assert.equal(finding?.location?.file, prefix + "skill.json");
    assert.ok(!JSON.stringify(mismatch).includes("DO_NOT_REPORT"));
  });

  it("does not override invalid YAML or accept mismatched, malformed or misplaced metadata", t => {
    const { root, write } = workspace(t);
    const prefix = "group/report/1.2.3/";
    write(prefix + "skill.md", "No inline header.");
    for (const json of [
      "{broken", JSON.stringify({ ...metadata, entry: "other.md" }),
      JSON.stringify({ ...metadata, version: "1.2.4" }),
      JSON.stringify({ name: "report" })
    ]) {
      write(prefix + "skill.json", json);
      assert.deepEqual(blocking(scan(root)), ["STRUCT002"]);
    }
    write(prefix + "skill.json", JSON.stringify(metadata));
    write(prefix + "skill.md", "---\nname: [\n---\n");
    assert.ok(blocking(scan(root)).includes("STRUCT002"));
    write("group/other/1.2.3/SKILL.md", "No inline header.");
    write("group/other/1.2.3/skill.json", JSON.stringify({ ...metadata, name: "other" }));
    assert.deepEqual(blocking(inspectTarget(path.join(root, "group/other/1.2.3"), { mode: "check" })),
      ["STRUCT002"]);
  });
});
