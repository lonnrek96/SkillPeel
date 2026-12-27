import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, type TestContext } from "node:test";
import { runCli } from "../../src/cli/cli.js";
import {
  EXIT_NEEDS_FIX,
  EXIT_PASS,
  inspectTarget,
  inspectTargetWithCache,
  type ScanReport
} from "../../src/index.js";

const advisoryRules = ["REF006", "STRUCT003", "STRUCT005"];
const codexManifest = JSON.stringify({ name: "my-plugin", skills: "./skills/" });
const portableManifest = JSON.stringify({ name: "my-plugin", version: "1.0.0" });

function skill(name: string, ...body: string[]) {
  return ["---", `name: ${name}`, "description: Generate a quarterly report.", "---", ...body, ""].join("\n");
}

function fixture(t: TestContext, kind: "codex" | "portable" = "codex") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "peel-plugin-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(relative: string, content: string) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  }
  const plugin = path.join(root, "packs", "my-plugin");
  const manifest = kind === "codex"
    ? write("packs/my-plugin/.codex-plugin/plugin.json", codexManifest)
    : write("packs/my-plugin/plugin.json", portableManifest);
  const entry = write("packs/my-plugin/skills/reports/SKILL.md",
    skill("Reports", "[Guide](../shared/guide.md)", "[Steps](../shared/guide.md#report-steps)"));
  write("packs/my-plugin/skills/shared/SKILL.md", skill("shared", "[Guide](guide.md)"));
  const guide = write("packs/my-plugin/skills/shared/guide.md", "# Report steps\n");
  return { root, plugin, entry, guide, manifest, write };
}

function blockingIds(report: ScanReport) {
  assert.equal(report.completeness, "complete");
  return report.findings.filter(f => f.severity === "P0" || f.severity === "P1")
    .map(f => f.ruleId).sort();
}

function assertPluginAdvisories(report: ScanReport) {
  const advisories = report.findings.filter(f => advisoryRules.includes(f.ruleId));
  assert.deepEqual(advisories.map(f => f.ruleId).sort(), ["REF006", ...advisoryRules]);
  assert.ok(advisories.every(f => f.severity === "P2"));
  assert.ok(advisories.filter(f => f.ruleId === "REF006")
    .every(f => f.standard === "platform-advisory" && f.confidence === "confirmed"));
  assert.deepEqual(blockingIds(report), []);
}

function invoke(args: string[]) {
  let stdout = "";
  let stderr = "";
  const code = runCli([...args, "--format", "json"], {
    stdout: chunk => { stdout += chunk; },
    stderr: chunk => { stderr += chunk; }
  });
  assert.equal(stderr, "");
  return { code, report: JSON.parse(stdout) as ScanReport };
}

for (const kind of ["codex", "portable"] as const) {
  it(`recognizes the ${kind} manifest from the plugin root and a containing scan`, t => {
    const { root, plugin } = fixture(t, kind);
    for (const target of [plugin, root]) {
      assertPluginAdvisories(inspectTarget(target, { mode: "scan" }));
      assert.deepEqual(blockingIds(inspectTarget(target, { mode: "scan", strict: true })),
        ["REF006", ...advisoryRules]);
    }
  });
}

it("requires explicit plugin scope for a standalone check and exposes both CLI modes", t => {
  const { plugin, entry } = fixture(t);
  const strictIds = ["REF006", ...advisoryRules];
  assert.deepEqual(blockingIds(inspectTarget(entry, { mode: "check" })), strictIds);
  assertPluginAdvisories(inspectTarget(entry, { mode: "check", pluginRoot: plugin }));

  const defaultScan = invoke(["scan", plugin]);
  assert.equal(defaultScan.code, EXIT_PASS);
  assertPluginAdvisories(defaultScan.report);
  const strictScan = invoke(["scan", plugin, "--strict"]);
  assert.equal(strictScan.code, EXIT_NEEDS_FIX);
  assert.deepEqual(blockingIds(strictScan.report), strictIds);
  const pluginCheck = invoke(["check", entry, "--plugin-root", plugin]);
  assert.equal(pluginCheck.code, EXIT_PASS);
  assertPluginAdvisories(pluginCheck.report);
});

it("keeps missing, case-mismatched, bad-anchor and out-of-bundle references blocking", t => {
  const { root, entry, write } = fixture(t);
  write("packs/outside.md", "# Outside\n");
  fs.writeFileSync(entry, skill("different-name",
    "[Valid](../shared/guide.md#report-steps)",
    "[Missing](../shared/missing.md)",
    "[Wrong case](../shared/Guide.md)",
    "[Wrong heading](../shared/guide.md#unknown)",
    "[Outside](../../../outside.md)"));

  const report = inspectTarget(root, { mode: "scan" });
  assert.equal(report.completeness, "complete");
  const escaping = report.findings.filter(f => f.ruleId === "REF006");
  assert.deepEqual(escaping.map(f => [f.location?.line, f.severity]).sort(),
    [[5, "P2"], [6, "P1"], [7, "P1"], [8, "P1"], [9, "P1"]]);
  assert.ok(blockingIds(report).includes("STRUCT005"));
});

it("invalidates cached plugin results after heading, strict mode and manifest changes", t => {
  const { root, plugin, guide, manifest } = fixture(t);
  const cacheFile = path.join(root, "cache.json");
  const scan = (strict = false) => inspectTargetWithCache(plugin, { mode: "scan", cacheFile, strict });

  assertPluginAdvisories(scan().report);
  assert.equal(scan().cacheHit, true);
  const strictScan = scan(true);
  assert.equal(strictScan.cacheHit, false);
  assert.deepEqual(blockingIds(strictScan.report), ["REF006", ...advisoryRules]);

  assertPluginAdvisories(scan().report);
  fs.writeFileSync(guide, "# Updated heading\n");
  const badAnchor = scan();
  assert.equal(badAnchor.cacheHit, false);
  assert.deepEqual(blockingIds(badAnchor.report), ["REF006"]);

  fs.writeFileSync(manifest, "{invalid json");
  const malformed = scan();
  assert.equal(malformed.cacheHit, false);
  assert.deepEqual(blockingIds(malformed.report), ["REF006", ...advisoryRules]);
});

it("does not accept a path, loose files, a symlink or metadata alone as a plugin", t => {
  const { root, plugin, entry, guide, manifest, write } = fixture(t);
  const hard = ["REF006", ...advisoryRules];
  write("packs/my-plugin/skills/reports/agents/openai.yaml", "interface: {}");
  const scan = () => inspectTarget(plugin, { mode: "scan" });
  assert.ok(!scan().findings.some(f => f.location?.file.endsWith("agents/openai.yaml")));
  for (const wrong of ["{}", '{"name":"my-plugin","skills":"../other"}', '{"skills":"./skills/"}']) {
    fs.writeFileSync(manifest, wrong);
    assert.deepEqual(blockingIds(scan()), hard);
    assert.equal(inspectTarget(entry, { mode: "check", pluginRoot: plugin }).completeness, "failed");
  }
  fs.unlinkSync(manifest);
  assert.deepEqual(blockingIds(scan()), hard);
  fs.symlinkSync(write("external.json", codexManifest), manifest);
  assert.deepEqual(blockingIds(scan()), hard);
  fs.unlinkSync(manifest);
  fs.writeFileSync(manifest, codexManifest);
  fs.unlinkSync(guide);
  fs.symlinkSync(write("external.md", "# Report steps"), guide);
  // The sibling's own local guide is unavailable too.
  assert.deepEqual(blockingIds(scan()), ["REF001", "REF006", "REF006"]);
  fs.unlinkSync(guide);
  fs.writeFileSync(guide, "# Report steps");
  fs.unlinkSync(path.join(path.dirname(guide), "SKILL.md"));
  assert.deepEqual(blockingIds(scan()), ["REF006", "REF006"]);
  assert.equal(invoke(["check", entry, "--plugin-root", root]).code, 2);
});

it("verifies nested references and ignores heading lookalikes in examples or HTML", t => {
  const { plugin, entry, guide, write } = fixture(t);
  fs.writeFileSync(entry, skill("reports", "[More](references/more.md)"));
  write("packs/my-plugin/skills/reports/references/more.md",
    "[Read](../../shared/guide.md#report-steps)");
  for (const hidden of ["~~~md\n# Report steps\n~~~", "<!--\n# Report steps\n-->",
    "<pre>\n# Report steps\n</pre>", "---\n# Report steps\n---", "    # Report steps"]) {
    fs.writeFileSync(guide, hidden);
    assert.deepEqual(blockingIds(inspectTarget(plugin, { mode: "scan" })), ["REF006"], hidden);
  }
  fs.writeFileSync(guide, "## Report steps");
  assert.deepEqual(blockingIds(inspectTarget(plugin, { mode: "scan" })), []);
});

it("keeps independent defects blocking and honors explicit severity overrides", t => {
  const { plugin, entry } = fixture(t);
  fs.writeFileSync(entry, skill("Not_Reports", "[Good](../shared/SKILL.md)",
    "[Escape](../../skills/shared/SKILL.md)", "[Missing](missing.md)", "[Absolute](/other/file)"));
  const report = inspectTarget(plugin, { mode: "scan" });
  assert.deepEqual(blockingIds(report), ["REF001", "REF006", "REF006", "STRUCT003", "STRUCT005"]);
  const configured = inspectTarget(plugin, { mode: "scan",
    config: { onlyRules: ["REF006"], rules: { REF006: { severity: "P1" } } } });
  assert.deepEqual(blockingIds(configured), ["REF006", "REF006", "REF006"]);
  assert.ok(!JSON.stringify(report).includes(fs.realpathSync(plugin)));
  assert.deepEqual(report.skills[0]?.plugin, { name: "my-plugin", manifest: ".codex-plugin/plugin.json" });
});

it("separates explicit scope in cached single-file checks and rechecks the manifest", t => {
  const { root, plugin, entry, guide, manifest } = fixture(t);
  const cacheFile = path.join(root, "cache.json");
  const check = (pluginRoot?: string) =>
    inspectTargetWithCache(entry, { mode: "check", pluginRoot, cacheFile });
  assertPluginAdvisories(check(plugin).report);
  assert.equal(check(plugin).cacheHit, true);
  assert.deepEqual(blockingIds(check().report), ["REF006", ...advisoryRules]);
  assert.equal(check(plugin).cacheHit, false);
  fs.writeFileSync(guide, "## New title");
  assert.deepEqual(blockingIds(check(plugin).report), ["REF006"]);
  assert.equal(check(root).report.completeness, "failed");
  fs.unlinkSync(manifest);
  assert.equal(check(plugin).report.completeness, "failed");
});

it("does not reuse stale results via an alias into a directory excluded from hashing", t => {
  const { plugin, root } = fixture(t);
  const moved = path.join(root, "node_modules", "pack");
  fs.mkdirSync(path.dirname(moved));
  fs.renameSync(plugin, moved);
  fs.symlinkSync(moved, path.join(root, "pack-alias"), "dir");
  const scan = () => inspectTargetWithCache(root, { mode: "scan", cacheFile: path.join(root, "cache.json") });
  assertPluginAdvisories(scan().report);
  fs.writeFileSync(path.join(moved, "skills/shared/guide.md"), "## Changed");
  assert.deepEqual(blockingIds(scan().report), ["REF006"]);
});
