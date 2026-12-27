import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../../src/cli/cli.js";
import {
  analyzeTriggerConditions,
  areTriggersMutuallyExclusive,
  discoverTarget,
  inspectTarget,
  EXIT_INCOMPLETE_OR_ERROR,
  EXIT_PASS,
  type ScanReport
} from "../../src/index.js";

function withFiles(
  files: Record<string, string>,
  fn: (dir: string) => void
): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-v02-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf8");
    }
    fn(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function invoke(argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = runCli(argv, {
    stdout: (s) => (stdout += s),
    stderr: (s) => (stderr += s)
  });
  return { code, stdout, stderr };
}

describe("v0.2 (SP-13..SP-25): platform adapters, deep drift, triggers, redundancy, config, explain/conflicts/budget", () => {
  it("SP-14..SP-17: recognizes Codex, Claude Code, Cursor, and Antigravity without double-counting unsupported files", () => {
    withFiles(
      {
        ".codex/skills/codex-demo/SKILL.md":
          "---\nname: codex-demo\ndescription: Codex adapter test skill with openai yaml.\n---\nBody.\n",
        ".codex/skills/codex-demo/agents/openai.yaml":
          "interface:\n  display_name: Codex Demo\n",
        ".claude/skills/claude-demo/SKILL.md":
          "---\nname: claude-demo\ndescription: Claude Code adapter test skill.\nallowed-tools: Read, Bash\nuser-invocable: true\n---\nBody.\n",
        ".cursor/skills/cursor-demo/SKILL.md":
          "---\nname: cursor-demo\ndescription: Cursor skill entry alongside mdc rule.\n---\nBody.\n",
        ".cursor/rules/style.mdc": "---\ndescription: Cursor MDC rule\n---\nUse semicolons.\n",
        ".cursorrules": "Legacy cursor rules.\n",
        ".agent/skills/agy-demo/SKILL.md":
          "---\nname: agy-demo\ndescription: Antigravity native skill entry.\n---\nBody.\n",
        ".agent/workflows/old.workflow.md": "Legacy workflow.\n"
      },
      (dir) => {
        const discovery = discoverTarget(dir, { mode: "scan" });
        const byName = new Map(discovery.skills.map((s) => [s.dirName, s]));
        assert.equal(discovery.skills.length, 4);
        assert.equal(byName.get("codex-demo")?.platform, "codex");
        assert.equal(byName.get("claude-demo")?.platform, "claude-code");
        assert.equal(byName.get("cursor-demo")?.platform, "cursor");
        assert.equal(byName.get("agy-demo")?.platform, "antigravity");

        // Unsupported formats (.mdc, .cursorrules, .workflow.md) recorded explicitly & not counted as skills
        const unsupported = discovery.skipped.filter(
          (s) => s.reason === "unsupported-format"
        );
        assert.equal(unsupported.length, 3);

        // Claude platform fields must NOT produce generic STRUCT errors
        const report = inspectTarget(dir, { mode: "scan" });
        assert.equal(
          report.findings.filter(
            (f) => f.skillId === ".claude/skills/claude-demo" && f.severity === "P1"
          ).length,
          0
        );
      }
    );
  });

  it("SP-19 & SP-20: statically checks Python click and Node/TS parseArgs, commander, and yargs drift without execution", () => {
    withFiles(
      {
        "py-click/SKILL.md":
          "---\nname: py-click\ndescription: Click CLI drift check sample.\n---\nRun with -o file.txt or --legacy.\n",
        "py-click/cli.py":
          "import click\n@click.command()\n@click.option('-o', '--output')\n# renamed --legacy to --output\ndef main(output): pass\n",
        "node-ts/SKILL.md":
          "---\nname: node-ts\ndescription: Node parseArgs drift check sample.\n---\nRun with -f json and --unknown-flag.\n",
        "node-ts/cli.ts":
          "import { parseArgs } from 'node:util';\nparseArgs({ strict: true, options: { format: { type: 'string', short: 'f' } } });\n",
        "node-yargs/SKILL.md":
          "---\nname: node-yargs\ndescription: Yargs drift check sample.\n---\nRun with -o out.json and --stale.\n",
        "node-yargs/cli.js":
          "import yargs from 'yargs';\nyargs(process.argv).option('output', { alias: 'o' }).parse();\n"
      },
      (dir) => {
        const report = inspectTarget(dir, { mode: "scan" });
        const drift = report.findings.filter((f) => f.ruleId === "DRIFT001");
        assert.equal(drift.length, 3);
        const flags = drift.map((f) => f.meta?.["flag"]).sort();
        assert.deepEqual(flags, ["--legacy", "--stale", "--unknown-flag"]);
      }
    );
  });

  it("SP-21: checks cross-doc consistency in README/AGENTS/CLAUDE while ignoring historical sections", () => {
    withFiles(
      {
        "demo/SKILL.md":
          "---\nname: demo\ndescription: Cross-document reference check skill.\n---\nBody.\n",
        "AGENTS.md": [
          "# Agents",
          "Read [active missing](docs/active-missing.md) before coding.",
          "",
          "## History",
          "Old link [historical missing](docs/old-archived.md) is archived."
        ].join("\n") + "\n"
      },
      (dir) => {
        const report = inspectTarget(dir, { mode: "scan" });
        const crossDoc = report.findings.filter((f) => f.ruleId === "DRIFT002");
        assert.equal(crossDoc.length, 1);
        assert.equal(crossDoc[0]?.location?.file, "AGENTS.md");
        assert.equal(crossDoc[0]?.location?.line, 2);
      }
    );
  });

  it("SP-22 & SP-23: parses zh/en positive vs negative trigger conditions and avoids false conflict on mutually exclusive skills", () => {
    const a = "用於網頁前端 CSS 樣式設計與動畫。不用於後端 API 資料庫查詢。";
    const b = "用於後端 API 與資料庫查詢設計。不用於網頁前端 CSS 樣式設計。";
    const parsedA = analyzeTriggerConditions(a);
    assert.ok(parsedA.exclusionClauses.length > 0);
    assert.equal(areTriggersMutuallyExclusive(a, b), true);

    withFiles(
      {
        "local/ui/SKILL.md": `---\nname: ui\ndescription: ${a}\n---\nUI body.\n`,
        "local/api/SKILL.md": `---\nname: api\ndescription: ${b}\n---\nAPI body.\n`
      },
      (dir) => {
        const report = inspectTarget(dir, { mode: "scan" });
        const overlaps = report.findings.filter(
          (f) => f.ruleId === "CONFLICT002"
        );
        assert.equal(overlaps.length, 0);
      }
    );
  });

  it("SP-24: detects duplicated instruction paragraphs across files (COST002) and ignores LICENSE metadata in REF002", () => {
    const repeatedParagraph =
      "Always verify database migrations in a clean staging environment before running deployment scripts against production tables.";
    withFiles(
      {
        "skill-a/SKILL.md": `---\nname: skill-a\ndescription: First skill sharing repeated guidance.\n---\n\n${repeatedParagraph}\n`,
        "skill-a/LICENSE": "MIT License\n",
        "skill-b/SKILL.md": `---\nname: skill-b\ndescription: Second skill sharing repeated guidance.\n---\n\n${repeatedParagraph}\n`
      },
      (dir) => {
        const report = inspectTarget(dir, { mode: "scan" });
        assert.equal(
          report.findings.filter((f) => f.ruleId === "COST002").length,
          1
        );
        // SP-11 real-world fix: LICENSE must not trigger REF002 orphan warning
        assert.equal(
          report.findings.filter((f) => f.ruleId === "REF002").length,
          0
        );
      }
    );
  });

  it("SP-25: validates custom config, supports explain, conflicts, and budget commands matching full scan", () => {
    withFiles(
      {
        "local/a/digest/SKILL.md":
          "---\nname: digest\ndescription: 摘要會議紀錄並產出行動清單\n---\nBody text one.\n",
        "local/b/recap/SKILL.md":
          "---\nname: recap\ndescription: 為會議紀錄製作摘要與重點整理\n---\nBody text two.\n",
        "good-config.json": JSON.stringify({
          rules: { STRUCT006: false },
          ignorePaths: []
        }),
        "bad-config.json": JSON.stringify({ unknownKey: true })
      },
      (dir) => {
        // explain
        const exp = invoke(["explain", "REF001"]);
        assert.equal(exp.code, EXIT_PASS);
        assert.match(exp.stdout, /REF001 —/);

        const expBad = invoke(["explain", "NONEXISTENT999"]);
        assert.equal(expBad.code, EXIT_INCOMPLETE_OR_ERROR);

        // conflicts matches full scan's CONFLICT findings
        const fullJson = invoke([
          "scan",
          dir,
          "--config",
          path.join(dir, "good-config.json"),
          "--format",
          "json"
        ]);
        const conflictsJson = invoke(["conflicts", dir, "--format", "json"]);
        const fullReport = JSON.parse(fullJson.stdout) as ScanReport;
        const conflictReport = JSON.parse(conflictsJson.stdout) as ScanReport;
        assert.equal(
          conflictReport.findings.length,
          fullReport.findings.filter((f) => f.ruleId.startsWith("CONFLICT"))
            .length
        );

        // budget
        const budget = invoke(["budget", dir, "--format", "json"]);
        assert.equal(budget.code, EXIT_PASS);
        const budgetObj = JSON.parse(budget.stdout) as {
          totals: { skillsTotal: number; knownTotalUnits: number };
        };
        assert.equal(budgetObj.totals.skillsTotal, 2);
        assert.ok(budgetObj.totals.knownTotalUnits > 0);

        // invalid config -> exit code 2
        const invalidCfg = invoke([
          "scan",
          dir,
          "--config",
          path.join(dir, "bad-config.json")
        ]);
        assert.equal(invalidCfg.code, EXIT_INCOMPLETE_OR_ERROR);
        assert.match(invalidCfg.stderr, /Unknown config key/);
      }
    );
  });
});
