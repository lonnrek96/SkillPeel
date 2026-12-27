# Platform Format & Compatibility Matrix (SP-13)

Only formats verified by automated synthetic test cases in `tests/` are listed as **Verified**. Unverified or host-internal runtime behaviors are explicitly marked **Unknown** or **Unsupported**.

| Platform | Entry File | Recognized Paths / Signals | Platform-Specific Fields | Platform or source | Status |
|---|---|---|---|---|---|
| **Agent Skills (Core Spec)** | `SKILL.md` | Any skill directory containing `SKILL.md` | `name`, `description`, `license`, `compatibility`, `metadata` | `agent-skills` | Verified (synthetic fixtures) |
| **OpenAI Codex** | `SKILL.md` (+ optional `agents/openai.yaml`) | `.codex/skills/`, `.agents/skills/`, or presence of `agents/openai.yaml` | `allowed-tools`, optional `agents/openai.yaml` metadata | `codex` | Verified (synthetic fixtures) |
| **Claude Code** | `SKILL.md` | `.claude/skills/` or Claude frontmatter fields | `allowed-tools`, `context`, `agent`, `model`, `user-invocable`, `disable-model-invocation`, `argument-hint`, `hooks` | `claude-code` | Verified (synthetic fixtures; platform fields not flagged as generic spec errors) |
| **Cursor** | `SKILL.md` | `.cursor/skills/` or `globs`/`alwaysApply` | `globs`, `alwaysApply` | `cursor` | Verified for `SKILL.md`; `.mdc` and `.cursorrules` explicitly reported as **Unsupported** and not double-counted |
| **Google Antigravity** | `SKILL.md` | `.agent/skills/`, `.gemini/config/skills/`, `.antigravity/` | `license`, `metadata`, `allowed-tools` | `antigravity` | Verified for `SKILL.md`; legacy `*.workflow.md` explicitly listed as **Unsupported** |
| **SkillHub Registry** | `skill.md` (versioned `<cat>/<name>/<ver>/skill.md`) | Optional SkillHub adapter (`v0.3` / SP-35) | Inline frontmatter or matching `skill.json` | `skillhub` | Opt-in adapter (standard scan remains independent of SkillHub) |
| **SkillHub Hermes export** | `<slug>.md` | Generated reference header and matching name, version and heading | `reference.kind`, `reference.name`, `reference.version` | Explicit parser input only | Verified reference classification |

The opt-in `discoverSkillHubRegistry` API accepts a body-only `skill.md` when a regular sibling `skill.json` declares `entry` as `skill.md`, the directory version, and string fields `name` and `description`. Metadata findings point to the JSON keys. Body references retain their original Markdown line numbers. Inline YAML takes precedence, including any parse errors. The standard `SKILL.md` checker continues to require frontmatter.

## Conflict scope

A collection scan compares the platform and relative directory group together. Skills directly inside the same folder share a group. For example, scanning either `skills/` or its parent compares `skills/digest` with `skills/recap`. The group is shown relative to the scan target as `.` or `skills`, respectively.

For nested layouts, the first folder below the collection groups related skills. For example, `local/a/report` and `local/b/report` are in the same group while `remote/b/report` is separate. A nested `skills/` directory or Git repository starts its own collection. SkillPeel uses the presence of a `.git` file or directory without reading its contents. A named host directory such as `.codex/skills/` takes precedence over shared frontmatter signals. Two projects with their own `.claude/skills/` directories remain separate.

The JSON report includes each skill's `scope` and `platform`. When conflict analysis runs, `summary.conflictPairs` counts pairs of successfully parsed entries in the same group and platform (`sameScope`) and all other pairs (`crossScope`). These counts include pairs with no findings. Only same-scope pairs qualify for trigger overlap checks. These groups are inferred from the layout. If your host loads a different set, review its configuration before acting on a candidate.

## Plugin packages

`scan` recognizes direct `skills/<slug>/SKILL.md` entries in packages inside the scanned tree. Detection is independent of the platform adapter. Neither a directory named `plugins` nor an `agents/openai.yaml` file establishes a package. SkillPeel checks the following layout signals, without attempting full manifest schema validation or runtime activation.

| Manifest relative to the package | Required evidence |
|---|---|
| `plugin.json` | Lowercase slug name, nonempty version string, conventional `skills/` layout |
| `.codex-plugin/plugin.json` | Lowercase slug name and an explicit `skills` field of `"./skills/"` or `"./skills"` |

The root manifest takes precedence. A conflicting skills path, invalid JSON, a symlinked manifest or a manifest larger than 256 KiB leaves automatic scans in standalone mode. SkillPeel never follows paths supplied by the manifest. See [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins).

- Scan the package root or a containing directory to include the manifest. A narrower scan of `skills/` or a single skill keeps standalone boundaries. For one skill, explicitly pass the exact enclosing package via `--plugin-root`. Invalid explicit roots exit 2.
- `--strict` disables package recognition. It cannot be combined with `--plugin-root`. The ESM equivalents are `strict: true` and `pluginRoot: "./my-plugin"` on `inspectTarget`, `inspectTargetWithCache` and `discoverTarget`. Use the same mode for snapshots and baselines.
- JSON skill summaries include `plugin.name` and `plugin.manifest` when recognized. The original rule IDs and locations are retained. Per-rule severity overrides take priority. Package warnings use `standard: "platform-advisory"` and do not assert that a host can run the skill.
- `REF006` checks a direct relative ascent to `skills/` and an exact-case descent into a sibling with its own `SKILL.md`. The source, entry and target must be readable regular files with no symlink components. A fragment requires a matching simple Markdown ATX heading in a .md file up to 2 MiB. Ambiguous syntax, raw HTML before the heading, encoded paths, missing files and escapes retain the blocking result. Dependency checks do not recursively import sibling instructions or add them to the referring skill's context estimate.
- `STRUCT003` and `STRUCT005` retain invalid names and mismatches as errors except when the only difference is ASCII letter case and the folder is a valid lowercase slug. For recognized packages `agents/openai.yaml` is host metadata, excluded from orphan candidates.
- A direct ascent to the package root can also resolve `README.md` or a nonempty Markdown file under `docs/`. These links use the same case, path and heading checks. Hidden components and additional traversals remain blocking. A confirmed link produces `REF006` with `meta.reason` set to `plugin-document`. An explicit plugin cache also hashes eligible documentation. Use a separate JSON file for the cache. Markdown, installer and plugin manifest filenames, symlinks and hard-linked files bypass caching.

## Source packages and reference exports

For a source folder directly under `tools/` or `src/`, `STRUCT005` recognizes a narrow Python installation pattern. A regular `install.py` beside `SKILL.md` (up to 256 KiB) must stage and copy a directory whose literal name matches both the declared name and the destination. The recognized `install` function uses a staging argument or a ZIP extracted into a temporary directory, checks for `SKILL.md`, then calls `shutil.copytree(source, target)`. Other layouts, dynamic names and ambiguous copies retain the original warning level. Matching evidence produces P2 with `confidence: "likely"` and both source locations. This is a static naming hint. It cannot verify Python behavior, the contents of an archive or the installed result. `--strict` disables this inference.

The ESM parser accepts generated reference text through `parseSkillDocument({ id, dirName, entryFile, rootRelativePath: ".", platform: "hermes", content })`. Supply a basename such as `report.md` or the project-relative `.hermes/skills/report.md`. The generated header, reference notice, skill marker with a three-part numeric version, filename and title must agree. The parser preserves body lines and link checks and sets `frontmatter.status` to `not-applicable`. A report identifies the record with `reference.kind: "hermes-reference"`. Separate these records from installed skills when counting a mixed inventory. Regular directory discovery continues to pick up only `SKILL.md` entries, which always require frontmatter.

## Unknown / Explicitly Unassumed Behaviors

- Simultaneous visibility across distinct platforms (`codex` vs `claude-code` vs `cursor`) is never assumed; same-name skills across scopes emit `CONFLICT003` (`status: unknown`).
- Runtime host truncation limits for `description` vary by host version and are not enforced as hard Agent Skills spec errors (`STRUCT006` is separated as `platform-advisory`).
