# Changelog

## 0.1.0-alpha.0 · 2026-12-27

First GitHub source alpha under Apache-2.0. The bundled skill uses a local build. The CI example scans the bundled skill separately from the intentionally broken fixture.

### Fixed

- Rule set `0.2.1` distinguishes generated Hermes reference bodies supplied to the parser, checks the actual entry filename in reference graphs and reports matching staged source names as portability hints. Verified package README and documentation links now retain a P2 warning. Incremental scans track the documents and avoid using them as cache destinations.
- Rule set `0.1.1` ties documented flags to the invoked script, recognizes local directory links and checks the enclosing slug of versioned source packages.
- The SkillHub adapter reads matching `skill.json` metadata for body-only registry entries. Normal `SKILL.md` validation and cross-skill boundary checks remain in force.
- Incremental scans invalidate older reports and account for empty directories and changes to the scan root.

### Added
- Rule set `0.2.0` recognizes plugin manifests within the scan boundary. New `--plugin-root` and `--strict` options support focused and standalone checks. Verified sibling dependencies and case-only differences are P2 portability warnings. Cache signatures cover scope, manifests and sibling changes.
- **Core Offline Checker (SP-01..SP-12)**: TypeScript ESM CLI (`check`, `scan`), safe read-only discovery with symlink boundary/cycle protection, UTF-8/CRLF/CJK line-accurate `SKILL.md` parser, fault-isolated rule engine, `STRUCT001`–`STRUCT006`, `REF001`–`REF006`, `COST001`, `CONFLICT001`–`CONFLICT004`, `DRIFT001`/`DRIFT003`, deterministic JSON + terminal reporters, JSON Schema, and read-only/no-exec regression suite.
- **Platform Adapters & Deep Analyzers (SP-13..SP-25)**: Codex, Claude Code, Cursor, and Antigravity adapters, Python (`argparse`, `click`) and Node/TS (`parseArgs`, `commander`, `yargs`) static CLI drift, cross-doc `DRIFT002`, zh/en mutually exclusive trigger analysis, `COST002` redundancy detection, custom JSON config loader, and `explain`, `conflicts`, `budget` commands.
- **Tracking, CI & SkillHub Contract (SP-26..SP-38)**: Line-independent finding fingerprints, snapshots, baseline gating (`--fail-on-new-only`), incomparable-safe diffs, content-addressed incremental cache, XSS-safe offline HTML reporter, SARIF 2.1.0 reporter, GitHub Actions CI example, standalone SkillHub registry adapter & versioned integration contract, and reproducible benchmark script.
- **Offline Behavioral Evaluation (SP-39..SP-49)**: Eval case schema & loader, offline `MockEvalProvider`, evaluators for implicit positive, negative false-trigger, explicit mention, multi-skill competition, paired with-vs-without, semantic contradiction, external security/quality report importer, and default-off `ModelProviderGuard` cost/privacy guardrails.
- **Public Surface & RC Readiness (SP-50..SP-60)**: Public Node.js ESM API, `skills/skillpeel/SKILL.md` Agent Skill entry, `en` & `zh-TW` reports (`--lang`), rule encyclopedia, bilingual quickstart & examples, privacy & Git history audit script, local tarball install acceptance (macOS), and Release Candidate checklist.
