export type PlatformKind =
  | "agent-skills"
  | "codex"
  | "claude-code"
  | "cursor"
  | "antigravity"
  | "hermes"
  | "skillhub"
  | "unknown";

export type LineEndingStyle = "lf" | "crlf" | "mixed" | "none";

export type ParseStatus =
  | "ok"
  | "missing-entry"
  | "unreadable"
  | "missing-frontmatter"
  | "invalid-frontmatter";

export interface SourceLocation {
  file: string;
  line: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  snippet?: string;
}

export interface EvidenceItem {
  location: SourceLocation;
  label?: string;
}

export interface ParseIssue {
  code:
    | "missing-entry"
    | "unreadable-entry"
    | "missing-frontmatter"
    | "unclosed-frontmatter"
    | "invalid-yaml"
    | "non-mapping-frontmatter";
  message: string;
  location?: SourceLocation;
}

export interface FrontmatterField {
  key: string;
  value: unknown;
  location: SourceLocation;
}

export interface FrontmatterResult {
  status: "ok" | "missing" | "unclosed" | "empty" | "invalid" | "not-applicable";
  raw: string | null;
  startLine: number | null;
  endLine: number | null;
  data: Record<string, unknown> | null;
  fields: Record<string, FrontmatterField>;
  errors: ParseIssue[];
}

export type MarkdownRefKind = "link" | "image" | "definition";

export interface ExtractedReference {
  sourceFile: string;
  kind: MarkdownRefKind;
  rawTarget: string;
  cleanedTarget: string;
  location: SourceLocation;
  isExternal: boolean;
  isFragmentOnly: boolean;
  isDynamic: boolean;
  isAbsolutePath: boolean;
}

export interface SkillResource {
  /** POSIX path relative to scan root */
  relativePath: string;
  /** POSIX path relative to skill directory */
  skillRelativePath: string;
  /** Absolute path on disk (internal only; never emitted in public reports) */
  absolutePath: string;
  sizeBytes: number;
  readable: boolean;
  readError?: string;
  isMarkdown: boolean;
}

export interface SkillBody {
  text: string;
  startLine: number;
  lines: string[];
}

export interface PluginInfo {
  name: string;
  manifest: "plugin.json" | ".codex-plugin/plugin.json";
}

export interface HermesReference {
  kind: "hermes-reference";
  name: string;
  version: string;
}

export interface SkillRecord {
  /** Generated project reference material supplied to the parser explicitly. */
  reference?: HermesReference;
  /** Literal copy destination found in a local source installer. */
  installTarget?: { name: string; location: SourceLocation };
  /** Validated package context. The absolute root is internal only. */
  plugin?: PluginInfo & { root: string };
  id: string;
  dirName: string;
  /** POSIX path of skill directory relative to scan root ("." when root is the skill) */
  rootRelativePath: string;
  /** POSIX path of SKILL.md relative to scan root, or null if missing */
  entryFile: string | null;
  platform: PlatformKind;
  scope: string;
  parseStatus: ParseStatus;
  parseIssues: ParseIssue[];
  lineEnding: LineEndingStyle;
  frontmatter: FrontmatterResult;
  body: SkillBody;
  resources: SkillResource[];
  /** Traversed directories, separate from files for cost and orphan analysis. */
  directories?: SkillResource[];
  references: ExtractedReference[];
}

export type SkipReason =
  | "symlink-outside-root"
  | "symlink-cycle"
  | "broken-symlink"
  | "unreadable"
  | "unsupported-format"
  | "ignored";

export interface SkippedEntry {
  path: string;
  reason: SkipReason;
  detail: string;
}

export type DiscoveryKind =
  | "single-skill"
  | "skill-collection"
  | "empty"
  | "missing-target"
  | "unreadable-target";

export interface DiscoveryResult {
  mode: "check" | "scan";
  targetLabel: string;
  rootRealPath: string | null;
  kind: DiscoveryKind;
  skills: SkillRecord[];
  skipped: SkippedEntry[];
  errors: Array<{ code: string; message: string; path: string }>;
}

export type Severity = "P0" | "P1" | "P2" | "P3";

export type Confidence = "confirmed" | "likely" | "needs-review" | "unknown";

export type FindingStatus =
  | "error"
  | "warning"
  | "info"
  | "needs-review"
  | "unknown";

export type RuleCategory =
  | "structure"
  | "integrity"
  | "drift"
  | "conflict"
  | "efficiency"
  | "safety";

export type RuleScope = "skill" | "collection";

export type RuleStandard = "agent-skills" | "platform-advisory" | "skillpeel";

export interface Finding {
  ruleId: string;
  category: RuleCategory;
  standard: RuleStandard;
  severity: Severity;
  confidence: Confidence;
  status: FindingStatus;
  skillId?: string;
  message: string;
  location?: SourceLocation;
  evidence: EvidenceItem[];
  suggestion?: string;
  fingerprint?: string;
  meta?: Record<string, unknown>;
}

export interface RuleExecutionError {
  ruleId: string;
  skillId?: string;
  message: string;
}

export type ScanCompleteness = "complete" | "incomplete" | "failed";

export type ScanOutcome =
  | "pass"
  | "empty"
  | "needs-review"
  | "needs-fix"
  | "incomplete"
  | "error";

export interface SkillSummary {
  /** Relative load group, interpreted together with platform. */
  scope?: string;
  reference?: HermesReference;
  plugin?: PluginInfo;
  id: string;
  name: string | null;
  entryFile: string | null;
  platform: PlatformKind;
  parseStatus: ParseStatus;
  resourceCount: number;
  findingCount: number;
  errorCount: number;
}

export interface ScanSummary {
  /** Present only if overlap analysis ran. Counts pairs of parsed entries. */
  conflictPairs?: { sameScope: number; crossScope: number };
  skillsTotal: number;
  skillsParsed: number;
  skillsWithErrors: number;
  findingsTotal: number;
  bySeverity: Record<Severity, number>;
  needsReviewCount: number;
  skippedCount: number;
  ruleErrorsCount: number;
}

export interface ScanReport {
  /** Public discovery diagnostics omit filesystem exception text. */
  discoveryErrors?: Array<{ code: string; path: string }>;
  schemaVersion: string;
  toolVersion: string;
  ruleSetVersion: string;
  mode: "check" | "scan";
  target: string;
  discoveryKind: DiscoveryKind;
  completeness: ScanCompleteness;
  outcome: ScanOutcome;
  summary: ScanSummary;
  skills: SkillSummary[];
  findings: Finding[];
  skipped: SkippedEntry[];
  ruleErrors: RuleExecutionError[];
}
