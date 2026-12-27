import { discoverTarget, type DiscoverOptions } from "./core/discovery/discover.js";
import {
  RuleEngine,
  type RuleDefinition
} from "./core/engine/ruleEngine.js";
import type { SkillPeelConfig } from "./core/config/config.js";
import type { ScanReport } from "./core/model/types.js";
import { getDefaultRules } from "./rules/index.js";

export interface InspectOptions extends Pick<DiscoverOptions, "mode" | "strict" | "pluginRoot"> {
  config?: SkillPeelConfig;
  rules?: RuleDefinition[];
}

export function inspectTarget(
  targetPath: string,
  options: InspectOptions
): ScanReport {
  const { mode, strict, pluginRoot } = options;
  const discovery = discoverTarget(targetPath, { mode, strict, pluginRoot });
  const engine = new RuleEngine(options.rules ?? getDefaultRules());
  return engine.run(discovery, options.config);
}

export { discoverTarget } from "./core/discovery/discover.js";
export { parseSkillDocument } from "./core/parser/skillParser.js";
export { extractMarkdownReferences } from "./core/parser/markdownRefs.js";
export { buildSkillReferenceGraph } from "./core/graph/referenceGraph.js";
export {
  countCostUnits,
  estimateSkillCost,
  COST_ESTIMATION_METHOD
} from "./core/analysis/costEstimator.js";
export { computeCollectionBudget } from "./core/analysis/collectionBudget.js";
export {
  analyzeTriggerConditions,
  areTriggersMutuallyExclusive
} from "./core/analysis/triggerAnalyzer.js";
export {
  analyzeSkillOverlaps,
  extractOverlapFeatures,
  extractExclusionClauses
} from "./core/analysis/overlapAnalyzer.js";
export {
  analyzeSkillCliDrift,
  parsePythonArgparse,
  parsePythonClick,
  parseNodeTsCli,
  extractDocFlagUsages
} from "./core/analysis/cliDrift.js";
export {
  loadConfigFile,
  discoverConfigInDir,
  validateConfigObject,
  InvalidConfigError
} from "./core/config/configLoader.js";
export {
  getRuleDocumentation,
  listAllRuleDocumentation,
  formatRuleExplanation
} from "./core/rules/ruleCatalog.js";
export {
  getPlatformAdapters,
  adaptSkillForPlatform,
  detectUnsupportedFormatsInDir,
  isKnownPlatformField,
  codexAdapter,
  claudeCodeAdapter,
  cursorAdapter,
  antigravityAdapter
} from "./adapters/registry.js";
export { validateAgainstSchema } from "./core/validation/schemaValidator.js";
export {
  RuleEngine,
  DuplicateRuleError,
  SCHEMA_VERSION,
  TOOL_VERSION,
  RULE_SET_VERSION
} from "./core/engine/ruleEngine.js";
export { resolveRuleConfig } from "./core/config/config.js";
export {
  getDefaultRules,
  structureRules,
  integrityRules,
  efficiencyRules,
  conflictRules,
  driftRules
} from "./rules/index.js";
export { formatTerminalReport } from "./reporters/terminalReporter.js";
export type { ReportLocale } from "./reporters/terminalReporter.js";
export { formatJsonReport } from "./reporters/jsonReporter.js";
export { formatHtmlReport, escapeHtml } from "./reporters/htmlReporter.js";
export {
  formatSarifReport,
  toSarifLog,
  validateSarifLog,
  SARIF_VERSION
} from "./reporters/sarifReporter.js";
export { assignStableFingerprints } from "./core/tracking/fingerprint.js";
export {
  createSnapshot,
  parseSnapshot,
  readSnapshotFile,
  writeSnapshotFile,
  InvalidSnapshotError,
  SNAPSHOT_SCHEMA_VERSION
} from "./core/tracking/snapshot.js";
export {
  diffSnapshots,
  evaluateAgainstBaseline
} from "./core/tracking/diff.js";
export { inspectTargetWithCache } from "./core/cache/incrementalCache.js";
export { discoverSkillHubRegistry } from "./adapters/skillhub/skillhubAdapter.js";
export {
  buildSkillHubContractEnvelope,
  parseSkillHubContractEnvelope,
  IncompatibleContractError,
  SKILLHUB_CONTRACT_VERSION
} from "./integrations/skillhubContract.js";
export { importExternalReport } from "./integrations/externalReports.js";
export type {
  ExternalReportStatus,
  ImportedExternalReport
} from "./integrations/externalReports.js";
export {
  validateEvalCases,
  loadEvalCasesFile,
  computeCaseSetDigest,
  EvalCaseValidationError
} from "./eval/caseLoader.js";
export { MockEvalProvider } from "./eval/mockProvider.js";
export { runEvalSuite, compareEvalRuns } from "./eval/runner.js";
export { ModelProviderGuard } from "./eval/providerGuard.js";
export type * from "./eval/types.js";
export {
  exitCodeForReport,
  EXIT_PASS,
  EXIT_NEEDS_FIX,
  EXIT_INCOMPLETE_OR_ERROR
} from "./cli/exitCodes.js";
export type * from "./core/model/types.js";
export type { SkillPeelConfig, RuleConfigObject, RuleConfigValue } from "./core/config/config.js";
export type { RuleDefinition, SkillRuleDefinition, CollectionRuleDefinition } from "./core/engine/ruleEngine.js";
export type { SkillCostBreakdown, OnDemandResourceCost } from "./core/analysis/costEstimator.js";
export type { SkillOverlapPair, OverlapRelation } from "./core/analysis/overlapAnalyzer.js";
export type { CliDriftAnalysis, ParsedCliSpec } from "./core/analysis/cliDrift.js";
