import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { inspectTarget } from "../../src/index.js";

function inspectExamples(lines: string[], onlyReport = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-cli-attribution-"));
  try {
    const files = {
      "SKILL.md": [
        "---", "name: cli-attribution", "description: Check attribution examples.", "---",
        ...lines
      ].join("\n"),
      "scripts/report.py": [
        "import argparse", "p = argparse.ArgumentParser()",
        "p.add_argument('--report')", "p.add_argument('--shared')",
        "# renamed --old-report to --report", "p.parse_args()"
      ].join("\n"),
      "examples/scripts/report.py": [
        "import argparse", "p = argparse.ArgumentParser()",
        "p.add_argument('--example')", "p.parse_args()"
      ].join("\n"),
      "scripts/local.js": [
        "function parseArgs() { return process.argv.slice(2) }", "parseArgs()"
      ].join("\n"),
      "scripts/print tool.js": [
        "import { parseArgs } from 'node:util';",
        "parseArgs({ options: { print: {", "  type: 'boolean',", "  short: 'p'", "} } });"
      ].join("\n"),
      "scripts/plugin.py": [
        "import argparse", "p = argparse.ArgumentParser()",
        "p.add_argument('--plugin')", "args, rest = p.parse_known_args()"
      ].join("\n")
    };
    for (const [file, content] of Object.entries(files)) {
      if (onlyReport && file !== "SKILL.md" && file !== "scripts/report.py") continue;
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), content);
    }
    const report = inspectTarget(dir, { mode: "check" });
    assert.equal(report.completeness, "complete");
    assert.deepEqual(report.ruleErrors, []);
    return report.findings.filter(
      ({ ruleId }) => ruleId === "DRIFT001" || ruleId === "DRIFT003"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("ignores external commands, runtime-only invocations, and standalone prose", () => {
  assert.deepEqual(inspectExamples([
    "The `--custom-flag` setting is discussed elsewhere.",
    "Run with --independent",
    "```css", ":root { --accent: blue; }", "```",
    "```sh",
    "python -B scripts/report.py --report && mkdir -p scratch; rm -rf scratch",
    "python -m pip --upgrade; python3 -m unittest -v",
    "python -c 'print(1)' scripts/report.py --outside",
    "node --check 'scripts/print tool.js' --outside",
    "node 'scripts/print tool.js' --print -p",
    "python /elsewhere/scripts/report.py --unrelated",
    "python missing/report.py --not-this-script",
    "python scripts/report.py -- --positional",
    "```"
  ]), []);
});

test("attributes each command independently across quotes, separators, and continued lines", () => {
  const continued = "    --old-report=out ; node scripts/print\\ tool.js --shared";
  const findings = inspectExamples([
    "```bash",
    "python3 -B './scripts/report.py' \\",
    continued,
    "python scripts/plugin.py --third-party | python scripts/report.py --unknown",
    "python scripts/report.py --report=\"value ; --quoted-text\" # --comment",
    "```",
    "Run `node \"scripts/print tool.js\" --bad` for this example."
  ]);
  assert.deepEqual(findings.map(({ ruleId, meta, location }) => [
    ruleId, meta?.["flag"], meta?.["scriptFile"], location?.line
  ]).sort(), [
    ["DRIFT001", "--bad", "scripts/print tool.js", 11],
    ["DRIFT001", "--old-report", "scripts/report.py", 7],
    ["DRIFT001", "--shared", "scripts/print tool.js", 7],
    ["DRIFT001", "--unknown", "scripts/report.py", 8],
    ["DRIFT003", "--third-party", "scripts/plugin.py", 8]
  ]);
  const renamed = findings.find(({ meta }) => meta?.["flag"] === "--old-report");
  assert.equal(renamed?.location?.column, continued.indexOf("--old-report") + 1);
  assert.equal(renamed?.meta?.["renamedTo"], "--report");
  assert.ok(renamed?.evidence.some(({ location }) => location.file === "scripts/report.py"));
});

test("resolves a literal cd locally and resets the working directory between examples", () => {
  const findings = inspectExamples([
    "```sh",
    "cd examples && python scripts/report.py --example",
    "python scripts/report.py --report",
    "cd ..",
    "python scripts/report.py --example",
    "cd \"$EXTERNAL\" && python scripts/report.py --unrelated",
    "```",
    "`cd examples && python scripts/report.py --report`",
    "`python scripts/report.py --example`"
  ]);
  assert.deepEqual(findings.map(f => [f.location?.line, f.meta?.scriptFile, f.meta?.flag]), [
    [7, "examples/scripts/report.py", "--report"],
    [9, "scripts/report.py", "--example"],
    [12, "examples/scripts/report.py", "--report"],
    [13, "scripts/report.py", "--example"]
  ]);
});

test("retains arguments after redirects and skips literal here-document contents", () => {
  const findings = inspectExamples([
    "```sh",
    "python scripts/report.py > out.txt --typo",
    "python scripts/report.py --report <file> --stale",
    "cat <<'END'",
    "python scripts/report.py --data",
    "END",
    "python scripts/report.py --later",
    "```"
  ]);
  assert.deepEqual(findings.map(f => f.meta?.flag), ["--typo", "--stale", "--later"]);
});

test("requires a supported parser and keeps unrelated prose out of the sole CLI", () => {
  assert.deepEqual(inspectExamples(["node scripts/local.js --width 20"]), []);
  assert.deepEqual(inspectExamples([
    "Run with --report or use curl --retry",
    "Theme colors include `--background`, `--report` and `--foreground`.",
    "Use `--primary` in the stylesheet."
  ], true), []);
});
