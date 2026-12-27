# SkillPeel Quickstart (English)

## 1. Install and Build

Use Git and Node.js 22 or 24 with npm. Installation normally needs network access. Scans run offline after the build.

```sh
git clone https://github.com/lonnrek96/SkillPeel.git
cd SkillPeel
npm ci
npm run build
node dist/cli/bin.js check examples/skills/valid-skill
```

For your own collection, replace the example path with an absolute folder path. Keep generated reports private.

## 2. Scan the Public Examples

```sh
node dist/cli/bin.js scan examples/skills
```

`examples/skills` contains two skills:
- `valid-skill`: passes with zero defects (`OK`).
- `broken-ref-skill`: references `references/missing-guide.md` on line 8 (`P1 REF001`), exiting with code `1` (`NEEDS FIX`).

## 3. Fix and Re-Scan

Create the missing file inside a copy of `examples/skills`, re-run `scan`, and confirm the exit code returns `0` (`PASS`).

## 4. Snapshots, Baselines & CI Gate

For CI, require at least one skill in the target directory.

```sh
node dist/cli/bin.js scan skills --fail-on-empty --format sarif > report.sarif
```

Without this option, a complete scan with no skills and no findings displays `NO SKILLS` and exits `0`. Use `--fail-on-empty` on `scan`, `conflicts` or `snapshot` to exit `2` instead, even with a baseline. The configuration equivalent is `{"failOnEmpty": true}`. Use `check` for a single skill directory where a missing entry is a `STRUCT001` defect.

For automation, check `discoveryKind` and `completeness` in JSON. In SARIF, inspect `runs[0].invocations[0]` for `executionSuccessful`, `properties.outcome` and `toolExecutionNotifications`. A completed scan can still find defects. An empty `results` list alone does not establish success.

Run `node dist/cli/bin.js conflicts skills` to see pair counts. Only skills with the same [scope and platform](../PLATFORM-COMPATIBILITY.md#conflict-scope) qualify for trigger overlap checks.

To compare against a saved baseline, run the following commands.

```sh
node dist/cli/bin.js snapshot examples/skills --snapshot-out baseline.json
node dist/cli/bin.js scan examples/skills --baseline baseline.json --fail-on-new-only
```

Here the snapshot writes the baseline and exits with code 1 because it records the deliberately broken example. The second command still shows that finding. With `--fail-on-new-only`, existing baseline defects exit `0` while any new P0/P1 defect exits `1`. Missing or incomplete baselines always exit `2`.

Keep the baseline separate from `--snapshot-out` and `--cache`. SkillPeel exits `2` before writing if either output points to the baseline, including through a link.

Use `node dist/cli/bin.js explain` to list rule IDs. For example, `--only REF001` checks for missing references. On `scan`, `check` and `snapshot`, `--only` overrides the configuration's `onlyRules`. An empty selection, an unknown ID or disabling every selected rule exits `2`.

## 5. Check a plugin and its standalone portability

```sh
node dist/cli/bin.js scan ./my-plugin
node dist/cli/bin.js check ./my-plugin/skills/report --plugin-root ./my-plugin
node dist/cli/bin.js scan ./my-plugin --strict
```

Include the manifest in the scan or supply the package root explicitly for one skill. Verified sibling links, references to the package README and Markdown under `docs/`, and case-only name differences produce P2 portability warnings. Use strict mode before distributing a skill separately. See [plugin package limits](../PLATFORM-COMPATIBILITY.md#plugin-packages).
