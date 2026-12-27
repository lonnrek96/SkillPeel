import type {
  RuleCategory,
  RuleScope,
  RuleStandard,
  Severity
} from "../model/types.js";
import { getDefaultRules } from "../../rules/index.js";

export interface RuleDocumentation {
  id: string;
  title: string;
  category: RuleCategory;
  standard: RuleStandard;
  scope: RuleScope;
  defaultSeverity: Severity;
  summary: string;
  rationale: string;
  limitations: string;
  remediation: string;
  goodExample: string;
  badExample: string;
}

const RULE_DOCS: Record<string, Omit<RuleDocumentation, "id" | "category" | "standard" | "scope" | "defaultSeverity" | "summary">> = {
  STRUCT001: {
    title: "Missing SKILL.md entry file",
    rationale: "Every Agent Skill directory must expose a SKILL.md entry file so hosts can discover and load it.",
    limitations: "Applies only to standard SKILL.md skills; alternative platform files (.mdc, skill.md) are handled by adapters.",
    remediation: "Create SKILL.md with valid YAML frontmatter containing name and description.",
    goodExample: "my-skill/SKILL.md with YAML frontmatter",
    badExample: "my-skill/ directory with no SKILL.md"
  },
  STRUCT002: {
    title: "Missing, unclosed, or invalid YAML frontmatter",
    rationale: "Broken frontmatter prevents reliable extraction of skill metadata across hosts.",
    limitations: "The SkillHub adapter accepts matching skill.json metadata. Explicitly parsed Hermes reference exports have no YAML requirement. Ordinary SKILL.md files still require valid frontmatter.",
    remediation: "Ensure frontmatter starts on line 1 with '---', ends with '---', and parses as a YAML mapping.",
    goodExample: "---\nname: report\ndescription: Generate summary reports.\n---",
    badExample: "---\nname: report\ndescription: [daily, weekly\n---"
  },
  STRUCT003: {
    title: "Missing or invalid frontmatter 'name'",
    rationale: "Agent Skills require a 1-64 char lowercase alphanumeric hyphenated slug in 'name'.",
    limitations: "Requires parsed frontmatter. A case-only difference from a valid plugin skill slug is a P2 advisory unless --strict is used.",
    remediation: "Set 'name' to a valid lowercase slug matching the parent directory.",
    goodExample: "name: release-checker",
    badExample: "name: Release Checker!"
  },
  STRUCT004: {
    title: "Missing or invalid frontmatter 'description'",
    rationale: "Hosts rely on 'description' to decide when to trigger a skill.",
    limitations: "Spec checks non-empty string up to 1024 chars; host-specific display truncation is advisory.",
    remediation: "Add a clear, concise description explaining what the skill does and when to use it.",
    goodExample: "description: Validate Agent Skills offline for broken links and CLI drift.",
    badExample: "(missing description field)"
  },
  STRUCT005: {
    title: "Frontmatter 'name' does not match parent directory",
    rationale: "Matching directory and frontmatter names avoids lookup mismatches across platforms.",
    limitations: "Matches the enclosing slug for versioned packages. Case-only differences in recognized plugins and matching staged Python installer names in source folders are P2 advisories unless --strict is used.",
    remediation: "Rename either the skill directory or the frontmatter 'name' so both match.",
    goodExample: "report/SKILL.md -> name: report",
    badExample: "report/SKILL.md -> name: summary"
  },
  STRUCT006: {
    title: "Platform advisory: brief description",
    rationale: "Very short descriptions often miss trigger conditions and cause under- or over-triggering.",
    limitations: "Platform advisory only (P3, needs-review), never treated as a hard Agent Skills spec violation.",
    remediation: "Add explicit usage triggers and boundaries to the description.",
    goodExample: "description: Generate monthly CSV summaries when the user supplies sales exports.",
    badExample: "description: 產生報表"
  },
  REF001: {
    title: "Missing local Markdown reference",
    rationale: "Broken links inside SKILL.md or linked docs cause agents to fail when loading on-demand context.",
    limitations: "Matches discovered files and directories. A trailing slash requires a directory. Directory links do not load their contents.",
    remediation: "Create the referenced file or directory, or fix the relative link path.",
    goodExample: "[Guide](docs/guide.md) where docs/guide.md exists",
    badExample: "[Missing](gone.md) where gone.md does not exist"
  },
  REF002: {
    title: "Candidate unreferenced (orphan) resource",
    rationale: "Unlinked files inside a skill directory may be stale leftovers.",
    limitations: "Candidate only (needs-review); files loaded dynamically via scripts or templates may still be used. SkillPeel never deletes files.",
    remediation: "Link the file from SKILL.md if needed, or verify whether it is dynamically loaded before manually removing.",
    goodExample: "All reference docs linked from SKILL.md",
    badExample: "old.md sitting unlinked in skill root"
  },
  REF003: {
    title: "Case-mismatch local reference",
    rationale: "Links differing in letter case work on case-insensitive macOS/Windows disks but break on Linux CI.",
    limitations: "Reported as status 'unknown' because reachability depends on filesystem case sensitivity.",
    remediation: "Update the link target to match the exact filename casing on disk.",
    goodExample: "[Guide](Guide.md) matching Guide.md",
    badExample: "[Guide](guide.md) when actual file is Guide.md"
  },
  REF004: {
    title: "Reference cycle detected",
    rationale: "Document cycles can cause naive loaders to loop; SkillPeel detects and terminates traversal cleanly.",
    limitations: "Observation only (P3 info); bidirectional cross-links may be intentional.",
    remediation: "Review whether bidirectional links are necessary.",
    goodExample: "Acyclic reference tree from SKILL.md",
    badExample: "a.md -> b.md -> a.md"
  },
  REF005: {
    title: "Dynamic or templated local reference",
    rationale: "Placeholder links like {topic}.md cannot be proven present statically.",
    limitations: "Marked 'unknown' rather than error so valid templates are never falsely blocked.",
    remediation: "Verify runtime values resolve to existing files.",
    goodExample: "Static link [Summary](docs/summary.md)",
    badExample: "Template link [Topic]({topic}.md) without runtime check"
  },
  REF006: {
    title: "Escaping or absolute local reference",
    rationale: "Absolute paths and '..' escapes break portability and violate skill boundary isolation.",
    limitations: "Verified sibling files, README.md and Markdown under docs/ in the same plugin are P2 advisories. Scan the package root or supply --plugin-root for a single skill. Use --strict to enforce standalone boundaries.",
    remediation: "Keep verified dependencies in the same plugin. For standalone use, include resources inside the skill directory.",
    goodExample: "[Script](scripts/run.py)",
    badExample: "[Secret](../../etc/hosts)"
  },
  COST001: {
    title: "Estimated context cost exceeds budget",
    rationale: "Oversized descriptions or bodies inflate prompt context on every activation.",
    limitations: "Uses deterministic CJK+ASCII unit heuristic, not exact provider tokenizer billing.",
    remediation: "Trim always-loaded descriptions and move heavy references into linked on-demand files.",
    goodExample: "Concise SKILL.md linking to modular references/",
    badExample: "Single 5000-unit SKILL.md with all tables inline"
  },
  COST002: {
    title: "Repeated instruction paragraphs across files",
    rationale: "Copy-pasted instructions waste context window and drift over time.",
    limitations: "Candidate only (needs-review); some safety reminders are intentionally repeated.",
    remediation: "Extract shared instructions into one linked reference file.",
    goodExample: "Single shared checklist referenced where needed",
    badExample: "Identical 30-unit paragraph pasted into 3 files"
  },
  CONFLICT001: {
    title: "Same-scope duplicate skill name",
    rationale: "Two skills with the same name in the same visible scope can shadow each other.",
    limitations: "Flagged as needs-review candidate with evidence from both skills.",
    remediation: "Rename one skill or place them in distinct scopes.",
    goodExample: "Unique names within each scope",
    badExample: "local/a/report and local/b/report both named 'report'"
  },
  CONFLICT002: {
    title: "Overlapping trigger descriptions",
    rationale: "Similar descriptions in the same scope can cause ambiguous skill selection.",
    limitations: "Lexical overlap produces review candidates only; mutually exclusive conditions are filtered out.",
    remediation: "Clarify trigger boundaries, add explicit exclusion clauses, or run competition evals.",
    goodExample: "Distinct scopes or explicit 'Do not use for...' boundaries",
    badExample: "Two skills both saying 'Summarize meeting notes'"
  },
  CONFLICT003: {
    title: "Cross-scope duplicate skill copy",
    rationale: "Tracks copies across platforms/scopes without falsely assuming simultaneous visibility.",
    limitations: "Marked 'unknown' because host loading rules determine visibility.",
    remediation: "Confirm whether cross-platform copies are intentionally mirrored.",
    goodExample: "Documented platform mirror",
    badExample: "Drifted copy across local/ and remote/"
  },
  CONFLICT004: {
    title: "Intentional skill collaboration observed",
    rationale: "Distinguishes explicit handoff/collaboration pairs from accidental trigger competition.",
    limitations: "Informational observation only (P3 info).",
    remediation: "No fix required unless handoff instructions are outdated.",
    goodExample: "draft hands off to review",
    badExample: "N/A (informational)"
  },
  DRIFT001: {
    title: "Documented CLI option not declared in script",
    rationale: "Stale flags in SKILL.md examples break agent tool calls.",
    limitations: "Matches literal local Python and Node/TS invocations to their own parser. Skips ambiguous shell wrappers and dynamic paths. A single CLI can also be identified by an explicit option instruction with a known alias or rename.",
    remediation: "Update SKILL.md examples to use the currently declared option name.",
    goodExample: "python scripts/export.py --output report.csv with add_argument('-o', '--output')",
    badExample: "python scripts/export.py --save report.csv after --save was renamed to --output"
  },
  DRIFT002: {
    title: "Cross-document stale reference in README/AGENTS/CLAUDE",
    rationale: "Top-level workspace docs drift when referenced skill paths or files move.",
    limitations: "Skips sections marked History/Changelog/Archive/Legacy to avoid flagging historical notes.",
    remediation: "Update the stale path or move outdated examples under a History section.",
    goodExample: "AGENTS.md links to existing docs/guide.md",
    badExample: "AGENTS.md links to removed docs/old-guide.md"
  },
  DRIFT003: {
    title: "Dynamic CLI argument delegation (unverifiable)",
    rationale: "Scripts using parse_known_args/passThroughOptions may forward options to plugins.",
    limitations: "Reported as 'unknown' rather than confirmed error to prevent false positives.",
    remediation: "Document which delegated sub-tool accepts the flag.",
    goodExample: "Explicitly declared options",
    badExample: "Unverified --theme forwarded via parse_known_args"
  }
};

export function getRuleDocumentation(ruleId: string): RuleDocumentation | null {
  const rule = getDefaultRules().find((r) => r.id === ruleId);
  if (!rule) return null;
  const extra = RULE_DOCS[rule.id];
  if (!extra) return null;
  return {
    id: rule.id,
    category: rule.category,
    standard: rule.standard,
    scope: rule.scope,
    defaultSeverity: rule.defaultSeverity,
    summary: rule.summary,
    ...extra
  };
}

export function listAllRuleDocumentation(): RuleDocumentation[] {
  return getDefaultRules()
    .map((r) => getRuleDocumentation(r.id))
    .filter((d): d is RuleDocumentation => d !== null);
}

export function formatRuleExplanation(doc: RuleDocumentation): string {
  return [
    `${doc.id} — ${doc.title}`,
    `Category: ${doc.category} | Standard: ${doc.standard} | Scope: ${doc.scope} | Default severity: ${doc.defaultSeverity}`,
    "",
    `Summary:      ${doc.summary}`,
    `Rationale:    ${doc.rationale}`,
    `Limitations:  ${doc.limitations}`,
    `Remediation:  ${doc.remediation}`,
    `Good example: ${doc.goodExample}`,
    `Bad example:  ${doc.badExample}`
  ].join("\n") + "\n";
}
