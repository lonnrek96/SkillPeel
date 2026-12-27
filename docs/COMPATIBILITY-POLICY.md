# Compatibility & Stabilization Policy (SP-52)

SkillPeel follows semantic versioning once `1.0.0` is formally released.

## Covered Public Contracts

1. **CLI interface** (`skillpeel check|scan|conflicts|budget|snapshot|diff|explain`):
   - Exit codes (`0` pass/review-only, `1` confirmed P0/P1 defects, `2` incomplete/error/invalid usage) are stable within a major version.
2. **Node.js ESM API** (`import { ... } from "skillpeel"`):
   - Exported functions and TypeScript definitions in `dist/index.d.ts`.
3. **JSON reports and snapshots**. The [scan report schema](../schemas/scan-report.schema.json) covers `check` and `scan`. Snapshots have a separate format.
   - Additive optional fields may be introduced in minor releases.
   - Removing required fields, renaming rule IDs, or changing exit code meanings requires a major version bump and explicit deprecation notice in `CHANGELOG.md`.

## Deprecation Policy

- Deprecated CLI flags, API exports, or rule IDs remain functional for at least one minor release cycle with documented replacements before removal in the next major release.
