# SkillPeel

**Scan your AI skills before they break.** Find missing files, stale CLI flags and conflicting instructions in local [Agent Skills](https://agentskills.io/specification).

[繁體中文快速開始](docs/zh-TW/QUICKSTART.md) · [English guide](docs/en/QUICKSTART.md) · [Rules](docs/rules/README.md) · [Apache-2.0](LICENSE)

SkillPeel reads the folders you choose. Static scans run offline, without API keys, uploads or execution of skill scripts. A passing report checks quality only. Review unfamiliar scripts separately before running them.

![Offline HTML report showing REF001 at line 8 of the broken skill and a suggested fix](docs/images/scan.png)

The example above points to a missing guide on line 8 of `SKILL.md`. Restore the guide or correct the link, then scan again.

## Try it from source

Use Git and Node.js 22 or 24 with npm. The first install normally downloads dependencies. This alpha is distributed through GitHub. You don't need a global install.

```sh
git clone https://github.com/lonnrek96/SkillPeel.git
cd SkillPeel
npm ci
npm run build
node dist/cli/bin.js check examples/skills/valid-skill
```

Expect **PASS**. Now try the full example folder, which includes one deliberately broken skill.

```sh
node dist/cli/bin.js scan examples/skills
node dist/cli/bin.js explain REF001
```

The scan reports `P1 REF001` at `broken-ref-skill/SKILL.md:8:26` and exits with code `1`. The second command explains the rule.

## Scan your own skills

Run these commands from the SkillPeel checkout. Replace the quoted paths with a skill folder containing `SKILL.md` or a collection of skill folders.

```sh
node dist/cli/bin.js check "/path/to/my-skill"
node dist/cli/bin.js scan "/path/to/skills"
node dist/cli/bin.js scan "/path/to/skills" --format html > report.html
```

Open `report.html` locally to filter findings by rule or severity. Reports may include snippets from your skills. Save them outside the scanned folder and review them before sharing.

| Goal | Command after building |
| --- | --- |
| Find overlapping triggers | `node dist/cli/bin.js conflicts examples/skills` |
| Estimate context usage | `node dist/cli/bin.js budget examples/skills` |
| Get a machine-readable report | `node dist/cli/bin.js scan examples/skills --format json` |
| Require skills and produce SARIF for CI | `node dist/cli/bin.js scan skills --fail-on-empty --format sarif > report.sarif` |
| Read a Traditional Chinese summary | `node dist/cli/bin.js scan examples/skills --lang zh-TW` |

For a standard scan, exit code **0** means no blocking findings, **1** means a confirmed P0 or P1 finding, and **2** means an incomplete scan or an error. Review warnings and skipped files before relying on a report.

An empty collection with no findings shows **NO SKILLS** and exits `0` by default. Use `--fail-on-empty` in CI to exit `2` if no skills were discovered. HTML and SARIF reports include scan diagnostics even when the findings list is empty.

The `conflicts` command shows how many pairs share a [scope and platform](docs/PLATFORM-COMPATIBILITY.md#conflict-scope). A count of zero in the same scope means no pair qualified for trigger comparison.

## Check plugin skills

```sh
node dist/cli/bin.js scan ./my-plugin
node dist/cli/bin.js check ./my-plugin/skills/report --plugin-root ./my-plugin
node dist/cli/bin.js scan ./my-plugin --strict
```

Include `plugin.json` or `.codex-plugin/plugin.json` in the scan to recognize shared files. A standalone check never searches parent folders. Use `--strict` to check whether a skill can travel on its own. See [supported layouts and limits](docs/PLATFORM-COMPATIBILITY.md).

## 中文簡介

SkillPeel 能在本機檢查單一技能或整個技能庫，找出引用缺檔、格式錯誤、文件與指令選項不一致、重複說明及觸發條件重疊。首次安裝通常需要網路，建置後可離線掃描。工具不會執行受檢腳本，掃描通過也不代表腳本安全。請參閱[繁體中文快速開始](docs/zh-TW/QUICKSTART.md)。

## Project

**0.1.0-alpha.2** · [Tested environments and limits](docs/RELEASE-CANDIDATE.md) · [Changelog](CHANGELOG.md)

- [Agent Skill instructions](skills/skillpeel/SKILL.md) · [CI example](examples/ci/github-actions-skillpeel.yml) · [JSON report schema](schemas/scan-report.schema.json)
- [Compatibility policy](docs/COMPATIBILITY-POLICY.md) · [Dependencies](docs/DEPENDENCIES.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
