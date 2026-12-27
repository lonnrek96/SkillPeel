import type { Severity } from "../model/types.js";

export interface RuleConfigObject {
  enabled?: boolean;
  severity?: Severity;
  options?: Record<string, unknown>;
}

export type RuleConfigValue = boolean | RuleConfigObject;

export interface SkillPeelConfig {
  /** Require a scan to discover at least one skill. */
  failOnEmpty?: boolean;
  /** Per-rule enable/disable, severity override, and rule-specific options */
  rules?: Record<string, RuleConfigValue>;
  /** Optional allowlist: when set, only rules whose ID is in this list run */
  onlyRules?: string[];
  /** Optional relative path prefixes excluded from findings */
  ignorePaths?: string[];
}

export interface ResolvedRuleConfig {
  enabled: boolean;
  severity: Severity;
  options: Record<string, unknown>;
}

export function resolveRuleConfig(
  ruleId: string,
  defaultSeverity: Severity,
  config?: SkillPeelConfig
): ResolvedRuleConfig {
  if (config?.onlyRules && !config.onlyRules.includes(ruleId)) {
    return { enabled: false, severity: defaultSeverity, options: {} };
  }

  const entry = config?.rules?.[ruleId];
  if (entry === undefined) {
    return { enabled: true, severity: defaultSeverity, options: {} };
  }
  if (typeof entry === "boolean") {
    return { enabled: entry, severity: defaultSeverity, options: {} };
  }

  return {
    enabled: entry.enabled ?? true,
    severity: entry.severity ?? defaultSeverity,
    options: entry.options ?? {}
  };
}
