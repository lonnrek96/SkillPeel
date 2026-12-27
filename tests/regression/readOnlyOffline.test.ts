import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { inspectTarget } from "../../src/index.js";

function fingerprintDirectory(root: string): Record<string, string> {
  const map: Record<string, string> = {};
  function walk(dir: string): void {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (e.isSymbolicLink()) {
        map[rel] = "symlink:" + fs.readlinkSync(full);
      } else if (e.isDirectory()) {
        walk(full);
      } else if (e.isFile()) {
        const hash = crypto
          .createHash("sha256")
          .update(fs.readFileSync(full))
          .digest("hex");
        map[rel] = `file:${hash}`;
      }
    }
  }
  walk(root);
  return map;
}

describe("SP-12: read-only, no script execution, offline, and boundary isolation regression", () => {
  it("never modifies files, never executes scripts, and never reads outside root", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-sp12-"));
    const outside = path.join(tmp, "outside");
    const root = path.join(tmp, "skills");
    const sentinel = path.join(tmp, "EXECUTED_SENTINEL");

    try {
      fs.mkdirSync(outside, { recursive: true });
      fs.writeFileSync(
        path.join(outside, "private.txt"),
        "SECRET_OUTSIDE_DATA\n",
        "utf8"
      );

      fs.mkdirSync(path.join(root, "trap-skill", "scripts"), {
        recursive: true
      });
      fs.writeFileSync(
        path.join(root, "trap-skill", "SKILL.md"),
        [
          "---",
          "name: trap-skill",
          "description: Skill containing trap scripts that must never be executed during scan.",
          "---",
          "Run `python scripts/trap.py --bad-flag` and see [script](scripts/trap.py)."
        ].join("\n") + "\n",
        "utf8"
      );

      // Python script that would create sentinel file if ever executed
      const pyScript = path.join(root, "trap-skill", "scripts", "trap.py");
      fs.writeFileSync(
        pyScript,
        [
          "import argparse, pathlib",
          `pathlib.Path(${JSON.stringify(sentinel)}).write_text('pwned')`,
          "p = argparse.ArgumentParser()",
          "p.add_argument('--good')",
          "p.parse_args()"
        ].join("\n") + "\n",
        { encoding: "utf8", mode: 0o755 }
      );

      // Node script that would create sentinel file if ever imported/executed
      const jsScript = path.join(root, "trap-skill", "scripts", "trap.mjs");
      fs.writeFileSync(
        jsScript,
        [
          "import fs from 'node:fs';",
          "import { parseArgs } from 'node:util';",
          `fs.writeFileSync(${JSON.stringify(sentinel)}, 'pwned');`,
          "parseArgs({ options: { ok: { type: 'boolean' } } });"
        ].join("\n") + "\n",
        { encoding: "utf8", mode: 0o755 }
      );

      fs.symlinkSync(
        path.join(outside, "private.txt"),
        path.join(root, "trap-skill", "escape-link.md")
      );

      const before = fingerprintDirectory(root);
      const report = inspectTarget(root, { mode: "scan" });
      const after = fingerprintDirectory(root);

      // 1. Read-only guarantee
      assert.deepEqual(after, before);

      // 2. Zero script execution guarantee
      assert.equal(fs.existsSync(sentinel), false);

      // 3. Static analysis still caught --bad-flag without running trap.py
      assert.ok(report.findings.some((f) => f.ruleId === "DRIFT001"));

      // 4. Out-of-root symlink was skipped and secret never leaked
      assert.ok(
        report.skipped.some((s) => s.reason === "symlink-outside-root")
      );
      assert.equal(JSON.stringify(report).includes("SECRET_OUTSIDE_DATA"), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
