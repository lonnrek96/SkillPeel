import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, type TestContext } from "node:test";
import type { ScanReport } from "../../src/core/model/types.js";
import { formatHtmlReport, formatSarifReport, inspectTarget, toSarifLog } from "../../src/index.js";

function createScan(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "peel-report-diagnostics-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    inspect: () => inspectTarget(root, { mode: "scan" }),
    writeSkill(body: string) {
      fs.mkdirSync(path.join(root, "helper"), { recursive: true });
      fs.writeFileSync(path.join(root, "helper", "SKILL.md"),
        `---\nname: helper\ndescription: Provide assistance with the task.\n---\n${body}\n`);
    }
  };
}

function sarif(report: ScanReport) {
  const run = toSarifLog(report).runs[0];
  assert.ok(run);
  const invocation = run.invocations?.[0];
  assert.ok(invocation);
  return { run, invocation, notifications: invocation.toolExecutionNotifications ?? [] };
}

it("reports a clean completed scan as a successful run without notifications", (t) => {
  const { inspect, writeSkill } = createScan(t);
  writeSkill("Assist with the task.");
  const report = inspect();
  assert.equal(report.findings.length, 0);
  const html = formatHtmlReport(report);
  assert.match(html, /Outcome: <strong>PASS<\/strong>/);
  assert.match(html, /No findings\./);
  assert.doesNotMatch(html, /Scan diagnostics/);
  const { run, invocation, notifications } = sarif(report);
  assert.equal(invocation.executionSuccessful, true);
  assert.equal(invocation.properties.outcome, "pass");
  assert.deepEqual(notifications, []);
  assert.deepEqual(run.results, []);
});

it("keeps a completed scan successful when a finding requires a fix", (t) => {
  const { inspect, writeSkill } = createScan(t);
  writeSkill("See [guide](missing.md).");
  const report = inspect();
  assert.ok(report.findings.some(({ ruleId }) => ruleId === "REF001"));
  const html = formatHtmlReport(report);
  assert.match(html, /Outcome: <strong>NEEDS-FIX<\/strong>/);
  assert.match(html, /helper\/SKILL\.md:5/);
  const { run, invocation, notifications } = sarif(report);
  assert.equal(invocation.executionSuccessful, true);
  assert.equal(invocation.properties.outcome, "needs-fix");
  assert.deepEqual(notifications, []);
  assert.equal(run.results.length, report.findings.length);
  const result = run.results.find(({ ruleId }) => ruleId === "REF001");
  assert.equal(result?.locations[0]?.physicalLocation.artifactLocation.uri, "helper/SKILL.md");
  assert.ok(result?.partialFingerprints?.["primaryLocationLineHash"]);
});

it("shows an empty completed scan as empty for both current and old reports", (t) => {
  const { inspect } = createScan(t);
  const current = inspect();
  for (const report of [current, { ...current, outcome: "pass" as const }]) {
    const html = formatHtmlReport(report);
    assert.match(html, /Outcome: <strong>EMPTY<\/strong>/);
    assert.match(html, /No SKILL\.md files found/);
    assert.doesNotMatch(html, /PASS|No findings\./);
    const { run, invocation, notifications } = sarif(report);
    assert.equal(invocation.executionSuccessful, true);
    assert.equal(invocation.properties.outcome, "empty");
    assert.deepEqual(notifications.map(({ descriptor, level }) => [descriptor.id, level]), [["no-skills", "note"]]);
    assert.deepEqual(run.results, []);
  }
});

it("reports a required empty scan as failed with a no-skills execution error", (t) => {
  const { root } = createScan(t);
  const report = inspectTarget(root, { mode: "scan", config: { failOnEmpty: true } });
  const html = formatHtmlReport(report);
  assert.match(html, /Outcome: <strong>ERROR<\/strong>/);
  assert.match(html, /This scan requires at least one skill/);
  assert.doesNotMatch(html, /PASS|No findings\./);
  const { invocation, notifications, run } = sarif(report);
  assert.equal(invocation.executionSuccessful, false);
  assert.equal(invocation.properties.completeness, "failed");
  assert.deepEqual(notifications.map(({ descriptor, level }) => [descriptor.id, level]), [["no-skills", "error"]]);
  assert.deepEqual(run.results, []);
});

it("retains the finding outcome when collection rules find a problem with no skills", (t) => {
  const { root } = createScan(t);
  fs.writeFileSync(path.join(root, "README.md"), "[guide](missing.md)\n");
  for (const [severity, outcome] of [["P2", "needs-review"], ["P1", "needs-fix"]] as const) {
    const report = inspectTarget(root, { mode: "scan", config: { rules: { DRIFT002: { severity } } } });
    assert.equal(report.discoveryKind, "empty");
    const html = formatHtmlReport(report);
    assert.match(html, new RegExp(`Outcome: <strong>${outcome.toUpperCase()}</strong>`));
    assert.match(html, /No SKILL\.md files found/);
    assert.match(html, /DRIFT002/);
    const { run, invocation, notifications } = sarif(report);
    assert.equal(invocation.executionSuccessful, true);
    assert.equal(invocation.properties.outcome, outcome);
    assert.deepEqual(run.results.map(({ ruleId }) => ruleId), ["DRIFT002"]);
    assert.deepEqual(notifications.map(({ descriptor, level }) => [descriptor.id, level]), [["no-skills", "note"]]);
  }
});

it("retains incomplete status for an empty discovery with unreadable paths", (t) => {
  const { inspect } = createScan(t);
  const report: ScanReport = {
    ...inspect(), completeness: "incomplete", outcome: "incomplete",
    skipped: [{ path: "locked/child", reason: "unreadable", detail: "EACCES /private/location" }]
  };
  const html = formatHtmlReport(report);
  assert.match(html, /Outcome: <strong>INCOMPLETE<\/strong>/);
  assert.match(html, /No readable skill entries were inspected/);
  assert.match(html, /locked\/child/);
  assert.doesNotMatch(html, /No SKILL\.md files found|No findings\.|\/private\/location/);
  const { run, invocation, notifications } = sarif(report);
  assert.equal(invocation.executionSuccessful, false);
  assert.equal(invocation.properties.discoveryKind, "empty");
  assert.equal(invocation.properties.outcome, "incomplete");
  assert.deepEqual(notifications.map(({ descriptor, level }) => [descriptor.id, level]), [
    ["skipped-unreadable", "error"], ["no-readable-entries", "error"]
  ]);
  assert.deepEqual(run.results, []);
});

it("marks ordinary skips as information without failing a completed scan", (t) => {
  const { inspect, writeSkill } = createScan(t);
  writeSkill("Assist with the task.");
  const report: ScanReport = {
    ...inspect(), skipped: [
      { path: "external", reason: "symlink-outside-root", detail: "/private/linked-directory" },
      { path: "old", reason: "broken-symlink", detail: "stat /private/deleted-target" }
    ]
  };
  const html = formatHtmlReport(report);
  assert.match(html, /Outcome: <strong>PASS<\/strong>/);
  assert.match(html, /Skipped a broken symbolic link/);
  assert.doesNotMatch(html, /\/private\//);
  const { invocation, notifications } = sarif(report);
  assert.equal(invocation.executionSuccessful, true);
  assert.deepEqual(notifications.map(({ descriptor, level }) => [descriptor.id, level]), [
    ["skipped-symlink-outside-root", "note"], ["skipped-broken-symlink", "note"]
  ]);
});

it("retains actual findings in an incomplete scan and sanitizes the runtime diagnostics", (t) => {
  const { inspect, writeSkill } = createScan(t);
  writeSkill("See [guide](missing.md).");
  const current = inspect();
  const unsafePath = "child/<img onerror='x'> #中文.md";
  const report: ScanReport = {
    ...current, completeness: "incomplete", outcome: "incomplete", target: "/private/scan-target",
    summary: { ...current.summary, conflictPairs: { sameScope: 2, crossScope: 3 } },
    skipped: [{ path: "file:///private/file-uri", reason: "unreadable", detail: "raw-skip-exception" }],
    ruleErrors: [
      { ruleId: "CUSTOM<1>", skillId: unsafePath, message: "raw-rule-exception at /private/secret" },
      { ruleId: "C:\\private\\absolute-rule", skillId: "\\\\machine\\private\\skill", message: "hidden" }
    ]
  };
  const html = formatHtmlReport(report);
  assert.match(html, /Any findings shown are partial/);
  assert.match(html, /REF001/);
  assert.match(html, /Same scope: 2 · Cross scope: 3/);
  assert.match(html, /child\/&lt;img onerror=&#39;x&#39;&gt; #中文\.md/);
  assert.match(html, /CUSTOM&lt;1&gt;/);
  assert.doesNotMatch(html, /<img|raw-.*-exception|private/);
  const { run, invocation, notifications } = sarif(report);
  assert.equal(invocation.executionSuccessful, false);
  assert.equal(run.results.length, current.findings.length);
  assert.deepEqual(invocation.properties.conflictPairs, { sameScope: 2, crossScope: 3 });
  assert.deepEqual(notifications.map(({ descriptor }) => descriptor.id), ["skipped-unreadable", "rule-error", "rule-error"]);
  assert.equal(notifications[1]?.properties?.ruleId, "CUSTOM<1>");
  assert.equal(notifications[1]?.locations?.[0]?.physicalLocation.artifactLocation.uri,
    "child/%3Cimg%20onerror%3D'x'%3E%20%23%E4%B8%AD%E6%96%87.md");
  assert.doesNotMatch(formatSarifReport(report), /raw-.*-exception|private/);
});

it("shows an unreadable skill entry even when discovery did not record a skip", (t) => {
  const { inspect, writeSkill } = createScan(t);
  writeSkill("Assist with the task.");
  const current = inspect();
  const report: ScanReport = {
    ...current, completeness: "incomplete", outcome: "incomplete",
    skills: current.skills.map((skill) => ({ ...skill, parseStatus: "unreadable" }))
  };
  assert.match(formatHtmlReport(report), /The skill entry could not be read.*helper\/SKILL\.md/);
  const { notifications } = sarif(report);
  assert.deepEqual(notifications.map(({ descriptor }) => descriptor.id), ["unreadable-entry", "no-readable-entries"]);
});

it("reports missing and unreadable targets from old reports without discovery errors", (t) => {
  const { root } = createScan(t);
  const current = inspectTarget(path.join(root, "missing"), { mode: "scan" });
  assert.equal(current.completeness, "failed");
  for (const discoveryKind of ["missing-target", "unreadable-target"] as const) {
    const report = { ...current, discoveryKind, discoveryErrors: undefined };
    const html = formatHtmlReport(report);
    assert.match(html, /Outcome: <strong>ERROR<\/strong>/);
    assert.match(html, new RegExp(discoveryKind));
    assert.doesNotMatch(html, /No findings\./);
    const { invocation, notifications, run } = sarif(report);
    assert.equal(invocation.executionSuccessful, false);
    assert.deepEqual(notifications.map(({ descriptor, level }) => [descriptor.id, level]), [[discoveryKind, "error"]]);
    assert.deepEqual(run.results, []);
  }
});

it("shows current discovery codes without trusting unknown diagnostic payloads", (t) => {
  const { inspect } = createScan(t);
  const report: ScanReport = {
    ...inspect(), completeness: "failed", outcome: "error", discoveryKind: "missing-target",
    discoveryErrors: [
      { code: "invalid-target", path: "relative/file.txt" },
      { code: "unexpected exception /private/target", path: "../outside" }
    ]
  };
  const html = formatHtmlReport(report);
  assert.match(html, /Expected a skill directory or a SKILL\.md file.*relative\/file\.txt/);
  assert.doesNotMatch(html, /private|outside/);
  const { notifications } = sarif(report);
  assert.deepEqual(notifications.map(({ descriptor }) => descriptor.id), ["invalid-target", "discovery-error"]);
  assert.equal(notifications[1]?.locations, undefined);
  assert.doesNotMatch(formatSarifReport(report), /private|outside/);
});
