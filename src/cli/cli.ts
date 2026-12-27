import { parseArgs } from "node:util";
import { readBaseline } from "./baseline.js";
import {
  inspectTarget,
  inspectTargetWithCache,
  discoverTarget,
  computeCollectionBudget,
  createSnapshot,
  readSnapshotFile,
  writeSnapshotFile,
  diffSnapshots,
  evaluateAgainstBaseline,
  formatJsonReport,
  formatTerminalReport,
  formatHtmlReport,
  formatSarifReport,
  exitCodeForReport,
  EXIT_PASS,
  EXIT_NEEDS_FIX,
  EXIT_INCOMPLETE_OR_ERROR,
  TOOL_VERSION,
  conflictRules,
  getDefaultRules,
  resolveRuleConfig,
  type SkillPeelConfig,
  type ReportLocale
} from "../index.js";
import {
  discoverConfigInDir,
  InvalidConfigError,
  loadConfigFile
} from "../core/config/configLoader.js";
import {
  formatRuleExplanation,
  getRuleDocumentation,
  listAllRuleDocumentation
} from "../core/rules/ruleCatalog.js";

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const HELP_TEXT = `SkillPeel v${TOOL_VERSION} — Local-first, offline quality checker for Agent Skills

Usage:
  skillpeel check <path> [options]       Inspect a single skill directory (or SKILL.md)
  skillpeel scan <path> [options]        Inspect a directory of skills (or a single skill)
  skillpeel conflicts <path> [options]   Run conflict & trigger overlap analysis only
  skillpeel budget <path> [options]      Show layered context cost breakdown
  skillpeel snapshot <path> [options]    Emit a snapshot JSON for baseline/diff tracking
  skillpeel diff <before> <after>        Compare two snapshot JSON files
  skillpeel explain [ruleId]             Explain a rule ID (or list all rules)
  skillpeel --help                       Show this help message
  skillpeel --version                    Show version

Options:
  -f, --format <terminal|json|html|sarif> Output format (default: terminal)
  -l, --lang <en|zh-TW>                   Report language (default: en)
  -c, --config <file>                     Load JSON rule configuration file
      --disable <ruleId>                  Disable a specific rule (repeatable)
      --only <ruleId>                     Select built-in rules by exact ID (repeatable)
      --snapshot-out <file>               Write scan snapshot JSON to file
      --baseline <file>                   Compare with a snapshot kept separate from outputs
      --fail-on-new-only                  With --baseline, block only on new P0/P1 defects
      --fail-on-empty                     Exit 2 if scan, conflicts or snapshot finds no skills
      --cache <file>                      Use incremental scan cache file
      --strict                            Use standalone checks without plugin or installer hints
      --plugin-root <dir>                 Include plugin context for one skill under <dir>/skills
  -h, --help                              Show help
  -v, --version                           Show version

Exit codes:
  0  Complete, advisory/review only, or empty without --fail-on-empty
  1  Confirmed P0/P1 defects found (scan complete)
  2  Incomplete scan, unreadable target, invalid config/baseline, rule error, or invalid CLI usage
`;

/** Resolve CLI overrides here so the ESM API can still use custom rule IDs. */
function configureCliRules(command: string, config: SkillPeelConfig): string[] {
  const rules = getDefaultRules();
  if (command === "conflicts") {
    config.onlyRules = conflictRules.map((rule) => rule.id);
  } else if (config.onlyRules !== undefined) {
    config.onlyRules = config.onlyRules.map((id) => id.trim());
    if (config.onlyRules.length === 0 || config.onlyRules.includes("")) {
      throw new Error("Provide at least one rule ID with --only or onlyRules. Empty entries are invalid.");
    }
    const known = new Set(rules.map((r) => r.id));
    for (const id of config.onlyRules) {
      if (!known.has(id)) {
        throw new Error(`Unknown rule ID '${id}' in --only / onlyRules. Run 'skillpeel explain' to list rules.`);
      }
    }
  }
  const enabled = rules
    .filter((r) => resolveRuleConfig(r.id, r.defaultSeverity, config).enabled)
    .map((r) => r.id);
  if (command !== "conflicts" && config.onlyRules && enabled.length === 0) {
    throw new Error(`All rules selected by --only / onlyRules are disabled (${config.onlyRules.join(", ")}).`);
  }
  return enabled;
}

export function runCli(
  argv: string[],
  io: CliIO = {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text)
  }
): number {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        format: { type: "string", short: "f", default: "terminal" },
        lang: { type: "string", short: "l", default: "en" },
        config: { type: "string", short: "c" },
        disable: { type: "string", multiple: true },
        only: { type: "string", multiple: true },
        "snapshot-out": { type: "string" },
        baseline: { type: "string" },
        "fail-on-new-only": { type: "boolean", default: false },
        "fail-on-empty": { type: "boolean" },
        cache: { type: "string" },
        strict: { type: "boolean" },
        "plugin-root": { type: "string" },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false }
      }
    });
  } catch (err) {
    io.stderr(
      `Error: ${err instanceof Error ? err.message : String(err)}\n\nRun 'skillpeel --help' for usage.\n`
    );
    return EXIT_INCOMPLETE_OR_ERROR;
  }

  if (parsed.values["version"]) {
    io.stdout(`${TOOL_VERSION}\n`);
    return EXIT_PASS;
  }

  if (parsed.values["help"] || parsed.positionals.length === 0) {
    io.stdout(HELP_TEXT);
    return EXIT_PASS;
  }

  const [command, arg1, arg2, ...extraPositionals] = parsed.positionals;
  const failOnEmpty = parsed.values["fail-on-empty"] === true;
  if (failOnEmpty && command !== "scan" && command !== "conflicts" && command !== "snapshot") {
    io.stderr("Error: --fail-on-empty applies to scan, conflicts and snapshot.\n");
    return EXIT_INCOMPLETE_OR_ERROR;
  }
  const strict = parsed.values["strict"] === true;
  const rawPluginRoot = parsed.values["plugin-root"];
  const pluginRoot = typeof rawPluginRoot === "string" ? rawPluginRoot : undefined;
  if (pluginRoot !== undefined) {
    if (strict) {
      io.stderr("Error: --strict and --plugin-root cannot be used together.\n");
      return EXIT_INCOMPLETE_OR_ERROR;
    }
    if (pluginRoot.trim() === "") {
      io.stderr("Error: --plugin-root requires a non-empty directory path.\n");
      return EXIT_INCOMPLETE_OR_ERROR;
    }
  }
  const format = parsed.values["format"];
  if (
    format !== "terminal" &&
    format !== "json" &&
    format !== "html" &&
    format !== "sarif"
  ) {
    io.stderr(
      `Error: Unsupported format '${String(format)}'. Use 'terminal', 'json', 'html', or 'sarif'.\n`
    );
    return EXIT_INCOMPLETE_OR_ERROR;
  }

  const rawLang = parsed.values["lang"];
  if (rawLang !== "en" && rawLang !== "zh-TW") {
    io.stderr(
      `Error: Unsupported language '${String(rawLang)}'. Use 'en' or 'zh-TW'.\n`
    );
    return EXIT_INCOMPLETE_OR_ERROR;
  }
  const lang: ReportLocale = rawLang;

  if (command === "explain") {
    if (!arg1) {
      const all = listAllRuleDocumentation();
      if (format === "json") {
        io.stdout(JSON.stringify(all, null, 2) + "\n");
      } else {
        for (const doc of all) {
          io.stdout(`${doc.id.padEnd(12)} ${doc.defaultSeverity}  ${doc.summary}\n`);
        }
      }
      return EXIT_PASS;
    }
    const doc = getRuleDocumentation(arg1);
    if (!doc) {
      io.stderr(`Error: Unknown rule ID '${arg1}'.\n`);
      return EXIT_INCOMPLETE_OR_ERROR;
    }
    if (format === "json") {
      io.stdout(JSON.stringify(doc, null, 2) + "\n");
    } else {
      io.stdout(formatRuleExplanation(doc));
    }
    return EXIT_PASS;
  }

  if (command === "diff") {
    if (!arg1 || !arg2 || extraPositionals.length > 0) {
      io.stderr("Error: 'diff' requires exactly two snapshot paths: diff <before> <after>\n");
      return EXIT_INCOMPLETE_OR_ERROR;
    }
    try {
      const before = readSnapshotFile(arg1);
      const after = readSnapshotFile(arg2);
      const diff = diffSnapshots(before, after);
      if (format === "json") {
        io.stdout(JSON.stringify(diff, null, 2) + "\n");
      } else {
        const lines = [
          `SkillPeel Diff · comparable=${diff.comparable}`,
          `  Added:        ${diff.added.length}`,
          `  Resolved:     ${diff.resolved.length}`,
          `  Persisting:   ${diff.persisting.length}`,
          `  Incomparable: ${diff.incomparable.length}`
        ];
        if (diff.costDelta.comparable) {
          lines.push(
            `  Cost delta:   total=${diff.costDelta.totalDelta >= 0 ? "+" : ""}${diff.costDelta.totalDelta} (desc=${diff.costDelta.descriptionDelta}, body=${diff.costDelta.bodyDelta}, on-demand=${diff.costDelta.onDemandDelta})`
          );
        }
        io.stdout(lines.join("\n") + "\n");
      }
      return diff.comparable ? EXIT_PASS : EXIT_INCOMPLETE_OR_ERROR;
    } catch (err) {
      io.stderr(
        `Error: ${err instanceof Error ? err.message : String(err)}\n`
      );
      return EXIT_INCOMPLETE_OR_ERROR;
    }
  }

  if (
    command !== "check" &&
    command !== "scan" &&
    command !== "conflicts" &&
    command !== "budget" &&
    command !== "snapshot"
  ) {
    io.stderr(
      `Error: Unknown command '${command}'. Expected 'check', 'scan', 'conflicts', 'budget', 'snapshot', 'diff', or 'explain'.\n\nRun 'skillpeel --help' for usage.\n`
    );
    return EXIT_INCOMPLETE_OR_ERROR;
  }

  if (!arg1) {
    io.stderr(
      `Error: Command '${command}' requires a target <path>.\n\nRun 'skillpeel --help' for usage.\n`
    );
    return EXIT_INCOMPLETE_OR_ERROR;
  }

  if (arg2 || extraPositionals.length > 0) {
    io.stderr(
      `Error: Unexpected extra arguments: ${[arg2, ...extraPositionals].filter(Boolean).join(" ")}\n`
    );
    return EXIT_INCOMPLETE_OR_ERROR;
  }

  let config: SkillPeelConfig = {};
  try {
    const explicitConfig = parsed.values["config"];
    if (typeof explicitConfig === "string" && explicitConfig.trim() !== "") {
      config = loadConfigFile(explicitConfig);
    } else {
      const discovered = discoverConfigInDir(arg1);
      if (discovered.config) {
        config = discovered.config;
      }
    }
  } catch (err) {
    if (err instanceof InvalidConfigError) {
      io.stderr(`Error: ${err.message}\n`);
      return EXIT_INCOMPLETE_OR_ERROR;
    }
    io.stderr(
      `Error loading config: ${err instanceof Error ? err.message : String(err)}\n`
    );
    return EXIT_INCOMPLETE_OR_ERROR;
  }

  if (failOnEmpty) config.failOnEmpty = true;
  const disabled = parsed.values["disable"];
  if (Array.isArray(disabled) && disabled.length > 0) {
    config.rules = { ...(config.rules ?? {}) };
    for (const id of disabled) {
      if (typeof id === "string" && id.trim() !== "") {
        config.rules[id.trim()] = false;
      }
    }
  }

  const only = parsed.values["only"];
  if (Array.isArray(only)) config.onlyRules = only.map(String);

  const mode = command === "check" ? "check" : "scan";
  const discoveryOptions = { mode, strict, pluginRoot } as const;

  if (command === "budget") {
    const discovery = discoverTarget(arg1, discoveryOptions);
    if (discovery.errors.length > 0) {
      io.stderr(`Error: ${discovery.errors[0]?.message}\n`);
      return EXIT_INCOMPLETE_OR_ERROR;
    }
    const budget = computeCollectionBudget(discovery);
    if (format === "json") {
      io.stdout(JSON.stringify(budget, null, 2) + "\n");
    } else {
      const lines = [
        `SkillPeel Budget · ${budget.totals.skillsTotal} skill(s) · ~${budget.totals.knownTotalUnits} known units`,
        `Method: ${budget.method}`,
        `Totals: description=${budget.totals.descriptionUnits}, body=${budget.totals.bodyUnits}, on-demand(dedup)=${budget.totals.deduplicatedOnDemandUnits}`,
        ""
      ];
      for (const s of budget.skills) {
        const dyn = s.hasUnknownDynamicCost ? " (+dynamic unknown)" : "";
        lines.push(
          `  - ${s.skillId}: total=${s.knownTotalUnits} (desc=${s.descriptionUnits}, body=${s.bodyUnits}, on-demand=${s.onDemandUnits})${dyn}`
        );
      }
      io.stdout(lines.join("\n") + "\n");
    }
    return EXIT_PASS;
  }

  const cache = parsed.values["cache"];
  const cacheFile = typeof cache === "string" && cache.trim() !== "" ? cache : undefined;
  const out = parsed.values["snapshot-out"];
  const snapshotOut = typeof out === "string" && out !== "" ? out : undefined;
  const baselinePath = parsed.values["baseline"];
  let enabledRuleIds: string[];
  let baseline: ReturnType<typeof readSnapshotFile> | undefined;
  try {
    enabledRuleIds = configureCliRules(command, config);
    if (typeof baselinePath === "string") {
      baseline = readBaseline(baselinePath, snapshotOut, cacheFile);
    }
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return EXIT_INCOMPLETE_OR_ERROR;
  }

  const report = cacheFile
    ? inspectTargetWithCache(arg1, { ...discoveryOptions, cacheFile, config }).report
    : inspectTarget(arg1, { ...discoveryOptions, config });

  let exitCode = exitCodeForReport(report);
  const failOnNewOnly = Boolean(parsed.values["fail-on-new-only"]);

  if (baseline) {
    try {
      const currentSnap = createSnapshot(report, enabledRuleIds);
      const evaluation = evaluateAgainstBaseline(baseline, currentSnap);
      if (evaluation.status !== "ok") {
        io.stderr(`Error: ${evaluation.reasons.join(" ")}\n`);
        return EXIT_INCOMPLETE_OR_ERROR;
      }
      if (report.completeness !== "complete") {
        exitCode = EXIT_INCOMPLETE_OR_ERROR;
      } else if (failOnNewOnly) {
        exitCode = evaluation.newBlockingCount > 0 ? EXIT_NEEDS_FIX : EXIT_PASS;
      }
    } catch (err) {
      io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
      return EXIT_INCOMPLETE_OR_ERROR;
    }
  }

  if (command === "snapshot" || snapshotOut) {
    const discovery = discoverTarget(arg1, discoveryOptions);
    const snap = createSnapshot(report, enabledRuleIds, discovery);
    if (snapshotOut) {
      writeSnapshotFile(snapshotOut, snap);
    }
    if (command === "snapshot") {
      io.stdout(JSON.stringify(snap, null, 2) + "\n");
      return exitCode;
    }
  }

  if (format === "json") {
    io.stdout(formatJsonReport(report));
  } else if (format === "html") {
    io.stdout(formatHtmlReport(report));
  } else if (format === "sarif") {
    io.stdout(formatSarifReport(report));
  } else {
    io.stdout(formatTerminalReport(report, lang));
  }

  return exitCode;
}
