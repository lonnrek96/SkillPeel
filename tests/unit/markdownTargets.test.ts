import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, type TestContext } from "node:test";
import { classifyTarget, extractMarkdownReferences } from "../../src/core/parser/markdownRefs.js";
import { inspectTarget } from "../../src/index.js";

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "peel-markdown-targets-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(relative: string, text: string) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  }
  return { root, write };
}

function skill(name: string, ...lines: string[]) {
  return ["---", `name: ${name}`, "description: Generate a report when requested.", "---",
    ...lines, ""].join("\n");
}

it("preserves UTF-16 target spans while masking links inside inline code", () => {
  const lines = [
    "`😀` [guide](guide.md)",
    "😀 ``[ignored](hidden.md) and `😀` inside`` [image ![alt](asset.png)](guide.md)",
    "Text with an unmatched `` followed by [guide](guide.md)"
  ];
  const refs = extractMarkdownReferences("SKILL.md", lines, 10);
  assert.deepEqual(refs.map(({ rawTarget }) => rawTarget), ["guide.md", "guide.md", "guide.md"]);
  for (const [index, ref] of refs.entries()) {
    const line = lines[index]!;
    assert.equal(ref.location.line, index + 10);
    assert.equal(ref.location.column, line.lastIndexOf("guide.md") + 1);
    assert.equal(ref.location.endColumn, ref.location.column + "guide.md".length);
  }
});

it("reports the actual missing link even when the formerly misparsed filename exists", t => {
  const { write } = fixture(t);
  const entry = write("report/SKILL.md", skill("report", "`😀` [guide](guide.md)"));
  write("report/(guide.m", "# Unrelated\n");
  const scan = () => inspectTarget(entry, { mode: "check" }).findings
    .filter(finding => finding.ruleId.startsWith("REF"));
  assert.deepEqual(scan().filter(finding => finding.ruleId === "REF001").map(finding => [
    finding.meta?.rawTarget, finding.meta?.missingPath, finding.location?.column
  ]), [["guide.md", "guide.md", 14]]);
  write("report/guide.md", "# Guide\n");
  assert.deepEqual(scan().map(finding => [finding.ruleId, finding.location?.file]), [
    ["REF002", "(guide.m"]
  ]);
});

it("checks local filenames with explicit query parameters and keeps uncertain targets dynamic", t => {
  const { write } = fixture(t);
  const missing = "missing.md?view=raw&lang=繁體中文#usage?";
  const entry = write("report/SKILL.md", skill("report",
    `[Missing](${missing})`, '[Present](<present.md?view=raw#usage> "Guide")',
    "[external](https://example.org/missing.md?view=raw#usage)"));
  write("report/present.md", "[Nested](nested.md?view=raw%20text#usage)\n");
  write("report/nested.md", "# Usage\n");
  const refs = inspectTarget(entry, { mode: "check" }).findings
    .filter(finding => finding.ruleId.startsWith("REF"));
  assert.deepEqual(refs.map(finding => [
    finding.ruleId, finding.meta?.rawTarget, finding.meta?.missingPath
  ]), [["REF001", missing, "missing.md"]]);

  for (const target of [
    "doc?.md", "*.md?view=raw#usage", "[ab].md?view=raw#usage",
    "{topic}.md?view=raw#usage", "doc.md?view={format}#usage", "doc.md?raw#usage",
    "doc.md?view=raw&flag#usage", "doc.md?view=%xx#usage"
  ]) {
    assert.equal(classifyTarget(target).isDynamic, true, target);
  }
  for (const target of ["https://example.org/doc.md?view=raw#usage", "//example.org/doc.md?view=raw#usage"]) {
    assert.deepEqual(classifyTarget(target), {
      cleanedTarget: target, isExternal: true, isFragmentOnly: false,
      isDynamic: false, isAbsolutePath: false
    });
  }
});

it("enforces plugin boundaries and verifies the heading after an explicit query", t => {
  const { root, write } = fixture(t);
  write("plugin.json", '{"name":"package","version":"1.0.0"}');
  write("docs/guide.md", "# Setup\n");
  write("skills/helper/SKILL.md", skill("helper", "# Setup"));
  const valid = "../../docs/guide.md?view=raw#setup";
  const invalid = "../../docs/guide.md?view=raw#unknown?";
  const outside = "../../../guide.md?view=raw#setup";
  const sibling = "../helper/SKILL.md?view=raw#setup";
  const entry = write("skills/report/SKILL.md", skill("report", ...[valid, invalid, outside, sibling]
    .map(target => `[Guide](${target})`)));
  const findings = inspectTarget(entry, { mode: "check", pluginRoot: root }).findings
    .filter(finding => finding.ruleId.startsWith("REF"))
    .sort((a, b) => a.location!.line - b.location!.line);
  assert.deepEqual(findings.map(finding => [
    finding.ruleId, finding.severity, finding.meta?.reason, finding.meta?.rawTarget
  ]), [
    ["REF006", "P2", "plugin-document", valid],
    ["REF006", "P1", "outside-skill-root", undefined],
    ["REF006", "P1", "outside-skill-root", undefined],
    ["REF006", "P2", "plugin-sibling", sibling]
  ]);
  const strict = inspectTarget(root, { mode: "scan", strict: true });
  assert.equal(strict.findings.filter(finding => finding.ruleId === "REF006" &&
    finding.severity === "P1").length, 4);
});
