# SkillPeel Rule Encyclopedia & Remediation Guide (SP-54)

Use the rule ID from your report to look up details in the built checkout.

| Rule ID | Category | Standard | Default | Scope | Summary |
|---|---|---|---|---|---|
| `STRUCT001` | structure | agent-skills | P1 | skill | Skill directory is missing required `SKILL.md` entry file. |
| `STRUCT002` | structure | agent-skills | P1 | skill | `SKILL.md` frontmatter is missing, unclosed, or invalid YAML. |
| `STRUCT003` | structure | agent-skills | P1 | skill | Required frontmatter `name` field is missing or violates spec syntax. |
| `STRUCT004` | structure | agent-skills | P1 | skill | Required frontmatter `description` field is missing or exceeds 1024 chars. |
| `STRUCT005` | structure | agent-skills | P1 | skill | Frontmatter `name` differs from the skill or versioned package directory name. |
| `STRUCT006` | structure | platform-advisory | P3 | skill | Platform advisory: very brief description may lack trigger context. |
| `REF001` | integrity | agent-skills | P1 | skill | Local Markdown reference points to a missing file or directory. |
| `REF002` | integrity | skillpeel | P3 | skill | Candidate unreferenced (orphan) resource inside skill directory (never deletes files). |
| `REF003` | integrity | skillpeel | P2 | skill | Case-mismatch local reference (`guide.md` vs `Guide.md`, status `unknown`). |
| `REF004` | integrity | skillpeel | P3 | skill | Reference cycle detected between Markdown documents (traversal stops cleanly). |
| `REF005` | integrity | skillpeel | P3 | skill | Dynamic or templated local reference cannot be verified statically. |
| `REF006` | integrity | agent-skills | P1 | skill | Local reference uses an absolute path or escapes the skill directory. |
| `COST001` | efficiency | skillpeel | P2 | skill | Estimated context cost exceeds configured layer budget (description/body/on-demand). |
| `COST002` | efficiency | skillpeel | P3 | collection | Repeated instruction paragraphs across files (trimmable candidate). |
| `CONFLICT001` | conflict | skillpeel | P2 | collection | Two skills in the same visible scope declare the same name (review candidate). |
| `CONFLICT002` | conflict | skillpeel | P2 | collection | Two skills in the same scope have overlapping trigger descriptions (review candidate). |
| `CONFLICT003` | conflict | skillpeel | P3 | collection | Cross-scope copy sharing the same name (visibility unknown). |
| `CONFLICT004` | conflict | skillpeel | P3 | collection | Intentional collaboration observed between sibling skills (informational). |
| `DRIFT001` | drift | skillpeel | P1 | skill | A documented option is absent from the specific Python or Node/TS script that receives it. |
| `DRIFT002` | drift | skillpeel | P2 | collection | Stale local reference in root `README.md`, `AGENTS.md`, or `CLAUDE.md` (historical sections ignored). |
| `DRIFT003` | drift | skillpeel | P3 | skill | CLI script delegates unknown arguments dynamically (cannot verify statically). |

Run `node dist/cli/bin.js explain REF001` with the relevant rule ID for rationale, limitations, remediation, and positive/negative examples.

## How to interpret static checks

- [Conflict scope](../PLATFORM-COMPATIBILITY.md#conflict-scope) uses both the platform and the collection path. `CONFLICT002` compares trigger descriptions only within that group. Duplicate names across groups are reported as `CONFLICT003`. The four rules share one pair analysis per scan. Setting `rules.CONFLICT002.options.similarityThreshold` changes the trigger threshold from its default of `0.35` before display rounding.
- `STRUCT005` compares names case-sensitively. In `report/1.2.3/SKILL.md`, the expected slug is `report`. This exception requires three numeric version components without leading zeros. A mismatched slug or a directory such as `latest` still triggers the rule.
- `REF001` resolves local files and directories from the discovery inventory. A trailing slash requires a directory. Linking a directory leaves its contents eligible for individual orphan checks.
- For a link such as `guide.md?view=raw#usage`, SkillPeel checks `guide.md` and retains the original link in the report. It recognizes simple `key=value` pairs separated by `&`. Ambiguous forms such as `guide-?.md`, `guide.md?raw` and templated queries remain dynamic (`REF005`).
- [Plugin scans](../PLATFORM-COMPATIBILITY.md#plugin-packages) report verified sibling files, package README and Markdown documentation links (`REF006`) and case-only slug differences (`STRUCT003`, `STRUCT005`) as P2 portability warnings. Invalid or unresolved references keep their normal severity. Use `--strict` to check standalone portability.
- [Source packages and reference exports](../PLATFORM-COMPATIBILITY.md#source-packages-and-reference-exports) can provide separate evidence. A matching staged installation name changes `STRUCT005` to P2 outside strict mode. A verified Hermes reference body passed explicitly to the parser needs no YAML header (`STRUCT002`).
- `DRIFT001` compares options with the script in the command. For example, in `python3 -B scripts/export.py --old`, only `--old` belongs to the script. Other commands and CSS custom properties are separate. Supported examples include quoted paths, simple shell separators and literal relative `cd` in a shell block. Variable paths, arbitrary wrappers and unsupported syntax can leave commands unchecked. A sole parser can also supply evidence for a short option instruction through a declared flag or an explicit rename. Dynamic delegation remains `DRIFT003`.
