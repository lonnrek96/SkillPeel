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
