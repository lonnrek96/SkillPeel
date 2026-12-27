# Dependencies & Third-Party Inventory (SP-57)

SkillPeel is licensed under [Apache-2.0](../LICENSE). The dependencies below retain their own licenses.

## Runtime Dependencies

| Package | Version Range | Locked Version | License | Purpose | Transitive Dependencies |
|---|---|---|---|---|---|
| `yaml` | `^2.7.0` | `2.9.1` | ISC | Strict YAML 1.2 frontmatter parsing with exact line/column source locations (`LineCounter` + AST ranges). | 0 |

## Development Dependencies

| Package | Version Range | Locked Version | License | Purpose |
|---|---|---|---|---|
| `typescript` | `^5.8.3` | `5.9.3` | Apache-2.0 | TypeScript compiler and type declarations (`dist/`). |
| `@types/node` | `^22.15.0` | `22.20.8` | MIT | Node.js standard library type definitions. |
| `undici-types` *(transitive of `@types/node`)* | — | `6.21.0` | MIT | Fetch/Undici type definitions referenced by `@types/node`. |

## Built-in Runtime Capabilities Used

- `node:fs`, `node:path`, `node:util` (`parseArgs`) — CLI argument parsing and read-only filesystem traversal.
- `node:test`, `node:assert/strict` — unit and integration test runner (no external test framework required).
