import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, type TestContext } from "node:test";
import {
  RuleEngine, getDefaultRules, inspectTarget, inspectTargetWithCache,
  parseSkillDocument, validateAgainstSchema, type PlatformKind
} from "../../src/index.js";

const reference = [
  "<!-- skillhub:hermes reference skill body -->", "", "# Hermes Reference Skill", "",
  "- This file is generated reference material for Hermes.", "", "---", "",
  '<!-- skillhub:skill name="daily-report" version="1.2.3" -->', "# daily-report",
  "[Broken](missing.md)"
].join("\n");

function parse(content: string, entryFile = "daily-report.md", platform: PlatformKind = "hermes") {
  const skill = parseSkillDocument({
    id: "daily-report", dirName: "daily-report", entryFile, rootRelativePath: ".", platform, content
  });
  const report = new RuleEngine(getDefaultRules()).run({
    mode: "check", kind: "single-skill", rootRealPath: null, targetLabel: "report",
    errors: [], skipped: [], skills: [skill]
  });
  return { skill, report };
}

it("identifies generated Hermes references while retaining link checks and original lines", () => {
  for (const entryFile of ["daily-report.md", ".hermes/skills/daily-report.md"]) {
    const { skill, report } = parse("\uFEFF" + reference.replaceAll("\n", "\r\n"), entryFile);
    assert.equal(skill.frontmatter.status, "not-applicable");
    assert.equal(skill.frontmatter.data, null);
    assert.equal(skill.parseStatus, "ok");
    assert.deepEqual(skill.parseIssues, []);
    assert.deepEqual(report.skills[0]?.reference, {
      kind: "hermes-reference", name: "daily-report", version: "1.2.3"
    });
    assert.deepEqual(report.findings.map(f => [f.ruleId, f.location?.file, f.location?.line]),
      [["REF001", entryFile, 11]]);
    const linked = parse(reference.replace("missing.md", "SKILL.md") + "\n[Self](daily-report.md)", entryFile);
    assert.deepEqual(linked.report.findings.map(f => [f.ruleId, f.location?.line]),
      [["REF001", 11], ["REF004", 12]]);
    const schema = JSON.parse(fs.readFileSync("schemas/scan-report.schema.json", "utf8"));
    assert.equal(validateAgainstSchema(report, schema).valid, true);
  }
});

it("never exempts a real entry, invalid YAML, mismatched markers or ordinary Markdown", () => {
  for (const { skill, report } of [
    parse(reference, "SKILL.md"), parse(reference, "skill.md"), parse(reference, "other.md"),
    parse(reference, "daily-report.md", "agent-skills"),
    parse(reference.replace("1.2.3", "current")), parse(reference.replace("# daily-report", "# another")),
    parse(reference.replace("skillhub:hermes", "example")), parse("# Just a note"),
    parse("---\nname: [broken\n---\n" + reference)
  ]) {
    assert.equal(skill.reference, undefined);
    assert.ok(report.findings.some(f => f.ruleId === "STRUCT002" && f.severity === "P1"));
  }
});

const installer = [
  '"""Install the staged report."""', "import pathlib", "import shutil",
  "def install(stage, destination):",
  '    target = destination / "daily-report"',
  '    source = pathlib.Path(stage) / "daily-report"',
  '    if not (source / "SKILL.md").is_file():',
  '        raise ValueError("Missing skill")',
  "    shutil.copytree(source, target)"
].join("\n");

function fixture(t: TestContext, parent = "tools") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "peel-source-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, parent, "report");
  fs.mkdirSync(dir, { recursive: true });
  const entry = path.join(dir, "SKILL.md");
  fs.writeFileSync(entry, "---\nname: daily-report\ndescription: Generate a daily report.\n---\n");
  const file = path.join(dir, "install.py");
  fs.writeFileSync(file, installer);
  return { root, entry, dir, file };
}

it("shows literal staging and installation evidence in check and scan, retaining strict checks", t => {
  const { root, dir, entry, file } = fixture(t);
  for (const report of [inspectTarget(root, { mode: "scan" }), inspectTarget(entry, { mode: "check" })]) {
    const finding = report.findings.find(f => f.ruleId === "STRUCT005");
    assert.equal(finding?.severity, "P2");
    assert.equal(finding?.confidence, "likely");
    assert.equal(finding?.meta?.reason, "source-install-name");
    assert.equal(finding?.evidence[1]?.location.line, 5);
    assert.ok(finding?.evidence[1]?.location.file.endsWith("install.py"));
    assert.ok(!JSON.stringify(report).includes(root));
  }
  assert.equal(inspectTarget(root, { mode: "scan", strict: true }).summary.bySeverity.P1, 1);
  assert.equal(inspectTarget(dir, { mode: "check", strict: true }).summary.bySeverity.P1, 1);
  assert.equal(inspectTarget(dir, { mode: "check", config: {
    rules: { STRUCT005: { severity: "P1" } }
  } }).outcome, "needs-fix");
  const nested = [
    "import tempfile", "import zipfile", ...installer.split("\n").slice(1, 5),
    "    if target.exists():", "        raise FileExistsError(str(target))",
    "    with zipfile.ZipFile(stage) as package, tempfile.TemporaryDirectory() as staging:",
    "        package.extractall(staging)",
    '        source = pathlib.Path(staging) / "daily-report"',
    '        if not (source / "SKILL.md").is_file():', "            raise ValueError()",
    "        destination.mkdir(parents=True, exist_ok=True)", "        shutil.copytree(source, target)"
  ].join("\n");
  fs.writeFileSync(file, nested);
  assert.equal(inspectTarget(dir, { mode: "check" }).summary.bySeverity.P1, 0);
  fs.writeFileSync(file, nested.replace("package.extractall(staging)", "pass"));
  assert.equal(inspectTarget(dir, { mode: "check" }).summary.bySeverity.P1, 1);
});

it("keeps weak, contradictory, conditional or symlinked installer evidence blocking", t => {
  const { root, dir, file } = fixture(t);
  const check = () => inspectTarget(dir, { mode: "check" }).summary.bySeverity.P1;
  for (const code of [
    installer.replace("daily-report", "different"), installer.replace('Path(stage) / "daily-report"', "Path(stage) / name"),
    installer.replace("    source", "    target, other = destination / 'different', None\n    source"),
    installer.replace("Path(stage)", "Path(destination)"),
    installer.replace("Path(stage)", "Path(unbound_stage)"),
    installer.replace("    target", "    if True:\n        raise RuntimeError()\n    target"),
    installer.replace("    target", "    shutil = None\n    target"),
    installer.replace("    shutil.copytree", "    if False:\n        shutil.copytree"),
    installer.replace("    shutil.copytree", "    # shutil.copytree"), installer.replace("SKILL.md", "guide.md"),
    '"""Example\n' + installer.slice(installer.indexOf("import pathlib")) + '\n"""',
    installer + "\n    shutil.copytree(source, other)", installer + "\n#" + "x".repeat(256 * 1024)
  ]) {
    fs.writeFileSync(file, code);
    assert.equal(check(), 1);
  }
  fs.renameSync(file, path.join(dir, "helper.py"));
  fs.writeFileSync(path.join(dir, "helper.py"), installer);
  fs.symlinkSync("helper.py", file, "file");
  assert.equal(check(), 1);
  assert.equal(inspectTarget(root, { mode: "scan" }).summary.bySeverity.P1, 1);
  assert.equal(inspectTarget(fixture(t, "skills").dir, { mode: "check" }).summary.bySeverity.P1, 1);
});

it("invalidates cached source evidence when installation names change", t => {
  const { root, file, entry } = fixture(t, "src");
  const cacheFile = path.join(root, "cache.json");
  const check = () => inspectTargetWithCache(entry, { mode: "check", cacheFile });
  assert.equal(check().report.summary.bySeverity.P1, 0);
  assert.ok(check().cacheHit);
  fs.writeFileSync(file, installer.replace("daily-report", "other-report"));
  const changed = check();
  assert.equal(changed.cacheHit, false);
  assert.equal(changed.report.summary.bySeverity.P1, 1);
});
