# Source alpha verification

SkillPeel `0.1.0-alpha.2` uses rule set `0.2.3` and scan report schema `0.2.0`. This GitHub source distribution is licensed under [Apache-2.0](../LICENSE). The package stays private in npm configuration to prevent accidental publication.

## Reproduce the checks

From the repository root, use Node.js 22 or 24, npm and Python 3.

```sh
npm ci
npm run typecheck
npm test
npm run test:fixtures
npm run audit:privacy
node dist/cli/bin.js scan skills --fail-on-empty
node dist/cli/bin.js scan examples/skills
```

The first scan checks the bundled Agent Skill and should pass. The last scan deliberately exits with code 1 and reports one missing reference at line 8. The [quickstart](en/QUICKSTART.md) explains how to fix it in a copy. The privacy script matches selected patterns in working files and history. Always review the actual files, reports and commit metadata before sharing them.

## Coverage

- macOS on Apple silicon, Node.js 22 and 24. The source checks cover TypeScript compilation, CLI and API regression tests, and eight Python fixture checks.
- Native Linux and Windows installation and hosted GitHub Actions remain unverified. The [CI example](../examples/ci/github-actions-skillpeel.yml) targets the bundled `skills` directory and does not run automatically.
- The optional evaluation framework uses offline mock data in these tests. No live model or host activation is tested. See [format limits](PLATFORM-COMPATIBILITY.md).
