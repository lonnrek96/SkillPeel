import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../../src/cli/bin.js", import.meta.url));

function fixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skillpeel-cli-guards-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const skill = path.join(dir, "sample-skill");
  const baseline = path.join(dir, "input", "baseline.json");
  fs.mkdirSync(skill);
  fs.mkdirSync(path.dirname(baseline));

  function writeSkill(broken: boolean) {
    fs.writeFileSync(path.join(skill, "SKILL.md"), [
      "---",
      "name: sample-skill",
      "description: Read the local guide when processing a sample skill.",
      "---",
      "# Sample Skill",
      broken ? "Read [the missing guide](references/missing.md)." : "Read the guide when available.",
      ""
    ].join("\n"));
  }

  function run(command: string, ...args: string[]) {
    const result = spawnSync(process.execPath, [bin, command, skill, "--format", "json", ...args], {
      cwd: dir,
      encoding: "utf8",
      timeout: 15_000
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  }

  function createBaseline() {
    const result = run("snapshot", "--snapshot-out", baseline);
    assert.equal(result.status, 0, result.stderr);
    return fs.readFileSync(baseline, "utf8");
  }

  function configure(config: object) {
    const file = path.join(skill, ".skillpeelrc.json");
    fs.writeFileSync(file, JSON.stringify(config));
    return file;
  }

  return { dir, baseline, run, writeSkill, createBaseline, configure };
}

function createLink(t: TestContext, link: () => void) {
  try {
    link();
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EACCES" && code !== "ENOTSUP" && code !== "ENOSYS") throw error;
    t.skip(`Temporary filesystem does not support this link (${code})`);
    return false;
  }
}

const collisionCases = [
  { command: "scan", alias: "same path" },
  { command: "check", alias: "same path" },
  { command: "conflicts", alias: "same path" },
  { command: "snapshot", alias: "same path" },
  { command: "check", alias: "relative spelling" },
  { command: "scan", alias: "file symlink" },
  { command: "conflicts", alias: "parent symlink" },
  { command: "scan", alias: "hardlink" },
  { command: "check", alias: "missing baseline" }
] as const;

for (const { command, alias } of collisionCases) {
  for (const option of ["--snapshot-out", "--cache"] as const) {
    test(`${command} rejects ${option} colliding with a baseline (${alias})`, (t) => {
      const { dir, baseline, run, writeSkill, createBaseline } = fixture(t);
      const missing = alias === "missing baseline";
      writeSkill(false);
      const original = missing ? undefined : createBaseline();
      writeSkill(true);

      let output = baseline;
      if (alias === "relative spelling" || missing) {
        output = `.${path.sep}${path.relative(dir, baseline)}`;
      } else if (alias === "file symlink" || alias === "hardlink") {
        output = path.join(dir, "alias.json");
        if (!createLink(t, () => alias === "hardlink"
          ? fs.linkSync(baseline, output)
          : fs.symlinkSync(baseline, output, "file"))) return;
      } else if (alias === "parent symlink") {
        const aliasDir = path.join(dir, "alias-dir");
        if (!createLink(t, () => fs.symlinkSync(path.dirname(baseline), aliasDir,
          process.platform === "win32" ? "junction" : "dir"))) return;
        output = path.join(aliasDir, path.basename(baseline));
      }

      const otherOption = option === "--cache" ? "--snapshot-out" : "--cache";
      const otherOutput = path.join(dir, "other.json");
      const result = run(command, "--baseline", baseline, "--fail-on-new-only",
        option, output, otherOption, otherOutput);
      assert.deepEqual({
        status: result.status,
        baselinePreserved: missing ? !fs.existsSync(baseline) : fs.readFileSync(baseline, "utf8") === original,
        otherOutputExists: fs.existsSync(otherOutput)
      }, { status: 2, baselinePreserved: true, otherOutputExists: false }, result.stderr);
      assert.match(result.stderr, /baseline/i);
      if (!missing) assert.match(result.stderr, new RegExp(option));
    });
  }
}

test("cache path traversal cannot create an intermediate directory or overwrite the baseline", (t) => {
  const { dir, baseline, run, writeSkill, createBaseline } = fixture(t);
  writeSkill(false);
  const original = createBaseline();
  writeSkill(true);
  const intermediate = path.join(dir, "new");
  const cache = `${intermediate}${path.sep}..${path.sep}${path.relative(dir, baseline)}`;
  const output = path.join(dir, "output.json");
  const result = run("scan", "--baseline", baseline, "--cache", cache, "--snapshot-out", output);
  assert.deepEqual({
    status: result.status,
    baselinePreserved: fs.readFileSync(baseline, "utf8") === original,
    intermediateExists: fs.existsSync(intermediate),
    snapshotExists: fs.existsSync(output)
  }, { status: 2, baselinePreserved: true, intermediateExists: false, snapshotExists: false }, result.stderr);
  assert.match(result.stderr, /baseline/i);
  assert.match(result.stderr, /--cache/);
});

test("a dangling snapshot link cannot become the baseline when the cache creates a directory", (t) => {
  const { baseline, run, writeSkill, createBaseline } = fixture(t);
  writeSkill(false);
  const original = createBaseline();
  writeSkill(true);
  const parent = path.dirname(baseline);
  const alias = path.join(parent, "alias.json");
  if (!createLink(t, () => fs.symlinkSync("new/../baseline.json", alias, "file"))) return;
  const cache = path.join(parent, "new", "cache.json");
  const gate = ["--baseline", baseline, "--fail-on-new-only"];
  const result = run("scan", ...gate, "--cache", cache, "--snapshot-out", alias);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /--snapshot-out/);
  assert.equal(fs.existsSync(path.dirname(cache)), false);
  assert.equal(fs.readFileSync(baseline, "utf8"), original);
  assert.equal(run("scan", ...gate).status, 1);
});

test("a link to a new, separate file remains usable for snapshots and bypasses caching", (t) => {
  const { dir, baseline, run, writeSkill, createBaseline } = fixture(t);
  writeSkill(false);
  const original = createBaseline();
  writeSkill(true);
  const alias = path.join(dir, "alias.json");
  if (!createLink(t, () => fs.symlinkSync("distinct.json", alias, "file"))) return;
  const gate = ["--baseline", baseline, "--fail-on-new-only"];
  assert.equal(run("scan", ...gate, "--cache", alias).status, 1);
  assert.equal(fs.existsSync(alias), false);
  assert.equal(run("scan", ...gate, "--snapshot-out", alias).status, 1);
  assert.ok(fs.existsSync(path.join(dir, "distinct.json")));
  assert.equal(fs.readFileSync(baseline, "utf8"), original);
});

test("a newly created cache directory may precede .. in an independent snapshot path", (t) => {
  const { dir, baseline, run, writeSkill, createBaseline } = fixture(t);
  writeSkill(false);
  const original = createBaseline();
  writeSkill(true);
  const intermediate = path.join(dir, "new");
  const output = `${intermediate}${path.sep}..${path.sep}distinct.json`;
  const cache = path.join(intermediate, "cache.json");
  const gate = ["--baseline", baseline, "--fail-on-new-only"];
  const result = run("scan", ...gate, "--cache", cache, "--snapshot-out", output);
  assert.equal(result.status, 1, result.stderr);
  assert.ok(fs.existsSync(cache));
  assert.ok(fs.existsSync(path.join(dir, "distinct.json")));
  assert.equal(fs.readFileSync(baseline, "utf8"), original);
  assert.equal(run("scan", ...gate).status, 1);
});

test("separate directories can reuse the baseline filename and still detect a new missing reference", (t) => {
  const { dir, baseline, run, writeSkill, createBaseline } = fixture(t);
  const cache = path.join(dir, "cache", path.basename(baseline));
  const output = path.join(dir, "output", path.basename(baseline));
  fs.mkdirSync(path.dirname(output));
  writeSkill(false);
  const original = createBaseline();
  const args = ["--baseline", baseline, "--fail-on-new-only", "--cache", cache, "--snapshot-out", output];

  const unchanged = run("scan", ...args);
  assert.equal(unchanged.status, 0, unchanged.stderr);
  writeSkill(true);
  const changed = run("scan", ...args);
  assert.equal(changed.status, 1, changed.stderr);
  assert.ok(JSON.parse(changed.stdout).findings.some(({ ruleId, severity }: { ruleId: string; severity: string }) =>
    ruleId === "REF001" && severity === "P1"));
  assert.equal(fs.readFileSync(baseline, "utf8"), original);
  assert.equal(fs.existsSync(cache), true);
  assert.equal(fs.existsSync(output), true);
});

const invalidFilters: { name: string; flags: string[]; config?: object; diagnostic: RegExp }[] = [
  { name: "unknown CLI rule", flags: ["--only", "REFO01"], diagnostic: /REFO01/ },
  { name: "blank CLI rule", flags: ["--only", "  "], diagnostic: /blank|empty|whitespace/i },
  { name: "empty CLI rule", flags: ["--only="], diagnostic: /blank|empty/i },
  { name: "mixed CLI rules", flags: ["--only", "REF001", "--only", "REFO01"], diagnostic: /REFO01/ },
  { name: "mixed CLI rules with a blank", flags: ["--only", "REF001", "--only="], diagnostic: /blank|empty/i },
  { name: "all CLI rules disabled", flags: ["--only", "REF001", "--disable", "REF001"], diagnostic: /disabl|no .*rules/i },
  { name: "unknown configured rule", config: { onlyRules: ["REFO01"] }, flags: [], diagnostic: /REFO01/ },
  { name: "blank configured rule", config: { onlyRules: [" "] }, flags: [], diagnostic: /blank|empty|whitespace/i },
  { name: "empty configured allowlist", config: { onlyRules: [] }, flags: [], diagnostic: /blank|empty|at least one/i },
  { name: "mixed configured rules", config: { onlyRules: ["REF001", "REFO01"] }, flags: [], diagnostic: /REFO01/ },
  { name: "all configured rules disabled by CLI", config: { onlyRules: ["REF001"] }, flags: ["--disable", "REF001"], diagnostic: /disabl|no .*rules/i },
  { name: "all configured rules disabled by config", config: { onlyRules: ["REF001"], rules: { REF001: { enabled: false } } }, flags: [], diagnostic: /disabl|no .*rules/i }
];

for (const command of ["scan", "check"]) {
  for (const { name, config, flags, diagnostic } of invalidFilters) {
    test(`${command} rejects ${name} before writing reports`, (t) => {
      const { dir, run, writeSkill, configure } = fixture(t);
      writeSkill(true);
      if (config) configure(config);
      const cache = path.join(dir, "cache.json");
      const output = path.join(dir, "output.json");
      const result = run(command, ...flags, "--cache", cache, "--snapshot-out", output);
      assert.deepEqual({
        status: result.status,
        cacheExists: fs.existsSync(cache),
        snapshotExists: fs.existsSync(output)
      }, { status: 2, cacheExists: false, snapshotExists: false }, result.stderr);
      assert.match(result.stderr, config ? /onlyRules/ : /--only/);
      assert.match(result.stderr, diagnostic);
    });
  }
}

test("valid CLI rule selection overrides configured onlyRules and allows partial disables", (t) => {
  const { configure, run, writeSkill } = fixture(t);
  writeSkill(true);
  configure({ onlyRules: [" REF001 "] });
  const configured = run("check");
  assert.equal(configured.status, 1, configured.stderr);
  assert.deepEqual(JSON.parse(configured.stdout).findings.map(({ ruleId }: { ruleId: string }) => ruleId), ["REF001"]);

  configure({ onlyRules: ["REFO01"] });
  const override = run("check", "--only", "STRUCT001", "--only", " REF001 ", "--disable", "STRUCT001");
  assert.equal(override.status, 1, override.stderr);
  assert.deepEqual(JSON.parse(override.stdout).findings.map(({ ruleId }: { ruleId: string }) => ruleId), ["REF001"]);
});

test("snapshot requires exact rule IDs and honors an explicit selection over an empty list", (t) => {
  const { dir, configure, run, writeSkill } = fixture(t);
  writeSkill(true);
  const config = configure({ onlyRules: [] });
  const output = path.join(dir, "snapshot.json");
  const args = ["--config", config, "--snapshot-out", output];
  const invalid = run("snapshot", ...args, "--only", "ref001");
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /ref001/);
  assert.equal(fs.existsSync(output), false);
  const valid = run("snapshot", ...args, "--only", "STRUCT003");
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(output, "utf8")).enabledRules, ["STRUCT003"]);
});

test("conflicts retains its own rules and budget still runs without a rule allowlist", (t) => {
  const { dir, configure, run, writeSkill } = fixture(t);
  writeSkill(true);
  configure({ onlyRules: ["REFO01"] });
  const output = path.join(dir, "conflicts.json");
  const conflictRules = ["CONFLICT001", "CONFLICT002", "CONFLICT003", "CONFLICT004"];
  const conflicts = run("conflicts", "--only", "UNKNOWN", "--snapshot-out", output);
  assert.equal(conflicts.status, 0, conflicts.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(output, "utf8")).enabledRules, conflictRules);

  const disabled = run("conflicts", "--snapshot-out", output,
    ...conflictRules.flatMap((ruleId) => ["--disable", ruleId]));
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(output, "utf8")).enabledRules, []);

  const budget = run("budget", "--only", "UNKNOWN");
  assert.equal(budget.status, 0, budget.stderr);
  assert.equal(JSON.parse(budget.stdout).totals.skillsTotal, 1);
});
