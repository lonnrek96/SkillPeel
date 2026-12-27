# Contributing to SkillPeel

Thank you for your interest in contributing to SkillPeel.

## Local Setup & Tests

Requirements: Node.js `>=20.11.0`, npm, and Python 3 (for synthetic acceptance fixtures).

```sh
npm ci
npm run typecheck
npm test
npm run test:fixtures
```

## Adding a Rule

1. Implement the rule under `src/rules/<category>/` with a unique stable ID (duplicate IDs throw `DuplicateRuleError`).
2. Register it in `src/rules/index.ts`.
3. Add complete documentation in `src/core/rules/ruleCatalog.ts` and `docs/rules/README.md`.
4. Add unit tests covering positive, negative, and boundary/unknown cases under `tests/`.
5. Never execute inspected skill scripts, write to inspected directories, or introduce network calls in static rules.

## Privacy & Fixture Policy

- All public test fixtures must be synthetic or explicitly licensed.
- Never commit private paths, credentials, internal configs, or raw private scan reports.
- Run `node scripts/privacy-audit.mjs` before submitting changes.
