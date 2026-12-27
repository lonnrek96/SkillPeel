import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, type TestContext } from "node:test";
import { inspectTarget, inspectTargetWithCache, type ScanReport } from "../../src/index.js";

function fixture(t: TestContext, ...links: string[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "peel-plugin-docs-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pluginRoot = path.join(root, "package");

  function write(relative: string, content: string) {
    const file = path.join(pluginRoot, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  }

  const manifest = write("plugin.json", '{"name":"package","version":"1.0.0"}');
  const entry = write("skills/report/SKILL.md", [
    "---", "name: report", "description: Generate a report.", "---", ...links, ""
  ].join("\n"));
  const readme = write("README.md", "# Package\n");
  const guide = write("docs/nested/Guide.md", "# Setup\n");
  return { root, pluginRoot, entry, manifest, readme, guide, write };
}

function escaping(report: ScanReport) {
  assert.equal(report.completeness, "complete");
  return report.findings.filter(finding => finding.ruleId === "REF006")
    .sort((a, b) => (a.location?.line ?? 0) - (b.location?.line ?? 0));
}

it("recognizes package-relative README and nested docs from real skill documents", t => {
  const { root, pluginRoot, entry, write } = fixture(t,
    "[Overview](../../README.md)", "[More](references/more.md)");
  write("skills/report/references/more.md", "[Setup](../../../docs/nested/Guide.md#setup)");
  for (const report of [
    inspectTarget(root, { mode: "scan" }),
    inspectTarget(pluginRoot, { mode: "scan" }),
    inspectTarget(entry, { mode: "check", pluginRoot })
  ]) {
    const findings = escaping(report);
    assert.deepEqual(findings.map(f => f.meta?.target).sort(), ["README.md", "docs/nested/Guide.md"]);
    for (const finding of findings) {
      assert.equal(finding.severity, "P2");
      assert.equal(finding.standard, "platform-advisory");
      assert.equal(finding.meta?.reason, "plugin-document");
      assert.equal(finding.evidence?.[0]?.label, `verified plugin document '${finding.meta?.target}'`);
    }
    assert.ok(!JSON.stringify(report).includes(fs.realpathSync(pluginRoot)));
  }

  for (const report of [
    inspectTarget(pluginRoot, { mode: "scan", strict: true }),
    inspectTarget(entry, { mode: "check" })
  ]) {
    assert.deepEqual(escaping(report).map(f => f.severity), ["P1", "P1"]);
  }
});

it("keeps invalid paths, empty files, invalid headings and symlinks blocking", t => {
  const links = [
    "../../readme.md", "../../Docs/nested/Guide.md", "../../docs/nested/guide.md",
    "../../docs/nested/Guide.md#unknown", "../../docs/nested/Guide.md#",
    "../../docs/empty.md", "../../docs/dir.md", "../../docs/missing.md", "../../docs/.hidden.md",
    "../../docs/guide.txt", "../../CHANGELOG.md", "../../docs/link.md",
    "../../docs/link-dir/Guide.md", "../../docs/.hidden/Guide.md", "../../docs/node_modules/Guide.md",
    "../../docs/../README.md", "../../docs/./nested/Guide.md", "../../docs/nested//Guide.md",
    "../../docs/nested/%47uide.md", "../../../outside.md"
  ];
  const { pluginRoot, entry, manifest, guide, write } = fixture(t,
    ...links.map(link => `[Invalid](${link})`));
  write("docs/empty.md", "");
  write("docs/dir.md/resource.md", "# Resource");
  write("docs/guide.txt", "Text");
  write("CHANGELOG.md", "# Changelog");
  write("docs/.hidden/Guide.md", "# Hidden");
  write("docs/.hidden.md", "# Hidden file");
  write("docs/node_modules/Guide.md", "# Dependency");
  const outside = write("../outside.md", "# Outside");
  fs.symlinkSync(outside, path.join(pluginRoot, "docs/link.md"), "file");
  fs.symlinkSync(path.dirname(guide), path.join(pluginRoot, "docs/link-dir"), "dir");
  const scan = () => escaping(inspectTarget(entry, { mode: "check", pluginRoot }));
  assert.deepEqual(scan().map(f => f.severity), links.map(() => "P1"));

  const readmeLink = "[Readme](../../README.md)";
  const headingLink = "[Setup](../../docs/nested/Guide.md#setup)";
  fs.appendFileSync(entry, `${readmeLink}\n${headingLink}\n`);
  fs.writeFileSync(guide, "```md\n# Setup\n```\n");
  assert.deepEqual(scan().slice(-2).map(f => f.severity), ["P2", "P1"]);
  fs.unlinkSync(manifest);
  assert.ok(escaping(inspectTarget(pluginRoot, { mode: "scan" })).every(f => f.severity === "P1"));
});

it("never uses a package document or its alias as a cache file", t => {
  const { root, pluginRoot, entry, guide } = fixture(t, "[Setup](../../docs/nested/Guide.md#setup)");
  const alias = path.join(root, "cache.json");
  fs.symlinkSync(guide, alias, "file");
  for (const cacheFile of [guide, alias]) {
    for (const title of ["# Setup", "# Changed"]) {
      fs.writeFileSync(guide, title);
      const result = inspectTargetWithCache(entry, { mode: "check", pluginRoot, cacheFile });
      assert.equal(result.cacheHit, false);
      assert.equal(escaping(result.report)[0]?.severity, title === "# Setup" ? "P2" : "P1");
      assert.equal(fs.readFileSync(guide, "utf8"), title);
    }
  }
});

it("tracks allowed documents in explicit plugin cache and skips unrelated content", t => {
  const { root, pluginRoot, entry, readme, guide, write } = fixture(t,
    "[Overview](../../README.md)", "[Setup](../../docs/nested/Guide.md#setup)",
    "[New](../../docs/new/Note.md)");
  const cacheFile = path.join(root, "cache.json");
  const check = () => inspectTargetWithCache(entry, { mode: "check", pluginRoot, cacheFile });
  assert.equal(check().cacheHit, false);
  assert.equal(check().cacheHit, true);

  write("private.md", "# Private");
  write("docs/other/unrelated.txt", "Unrelated");
  write("docs/.hidden/ignored.md", "# Ignored");
  write("docs/node_modules/ignored.md", "# Ignored");
  assert.equal(check().cacheHit, true);

  fs.writeFileSync(guide, "# Reset\n");
  const changedHeading = check();
  assert.equal(changedHeading.cacheHit, false);
  assert.deepEqual(escaping(changedHeading.report).map(f => f.severity), ["P2", "P1", "P1"]);

  fs.writeFileSync(readme, "");
  const emptied = check();
  assert.equal(emptied.cacheHit, false);
  assert.deepEqual(escaping(emptied.report).map(f => f.severity), ["P1", "P1", "P1"]);

  const created = write("docs/new/Note.md", "# New");
  const added = check();
  assert.equal(added.cacheHit, false);
  assert.deepEqual(escaping(added.report).map(f => f.severity), ["P1", "P1", "P2"]);
  assert.equal(check().cacheHit, true);

  fs.unlinkSync(created);
  fs.symlinkSync(guide, created, "file");
  const linked = check();
  assert.equal(linked.cacheHit, false);
  assert.deepEqual(escaping(linked.report).map(f => f.severity), ["P1", "P1", "P1"]);
});
