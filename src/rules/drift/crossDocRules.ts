import fs from "node:fs";
import path from "node:path";
import type { CollectionRuleDefinition } from "../../core/engine/ruleEngine.js";
import type { Finding } from "../../core/model/types.js";
import { extractMarkdownReferences } from "../../core/parser/markdownRefs.js";
import { splitLinesPreserveInfo } from "../../core/utils/paths.js";

const CROSS_DOC_NAMES = ["README.md", "AGENTS.md", "CLAUDE.md"];
const HISTORICAL_HEADING_RE =
  /^#{1,6}\s+.*(?:history|changelog|archive|archived|deprecated|legacy|歷史|變更紀錄|舊版|過期說明|封存)/i;
const HISTORICAL_LINE_RE =
  /(?:formerly|previously|legacy|historical|deprecated example|舊版曾用|歷史範例|過去曾使用)/i;

export const crossDocConsistencyRule: CollectionRuleDefinition = {
  id: "DRIFT002",
  category: "drift",
  standard: "skillpeel",
  scope: "collection",
  defaultSeverity: "P2",
  summary:
    "Cross-document consistency: broken local references in root README.md, AGENTS.md, or CLAUDE.md (excluding historical sections).",
  run({ discovery, config }) {
    if (!discovery.rootRealPath) {
      return [];
    }

    const findings: Finding[] = [];

    for (const docName of CROSS_DOC_NAMES) {
      const fullPath = path.join(discovery.rootRealPath, docName);
      if (!fs.existsSync(fullPath)) {
        continue;
      }
      let content: string;
      try {
        content = fs.readFileSync(fullPath, "utf8");
      } catch {
        continue;
      }

      const { lines } = splitLinesPreserveInfo(content);
      // Track which line numbers fall inside a historical/changelog section
      const historicalLines = new Set<number>();
      let inHistoricalSection = false;
      let historicalLevel = 0;

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? "";
        const headingMatch = line.match(/^(#{1,6})\s+/);
        if (headingMatch && headingMatch[1]) {
          const level = headingMatch[1].length;
          if (HISTORICAL_HEADING_RE.test(line)) {
            inHistoricalSection = true;
            historicalLevel = level;
          } else if (inHistoricalSection && level <= historicalLevel) {
            inHistoricalSection = false;
          }
        }
        if (inHistoricalSection || HISTORICAL_LINE_RE.test(line)) {
          historicalLines.add(i + 1);
        }
      }

      const refs = extractMarkdownReferences(docName, lines, 1);
      for (const ref of refs) {
        if (
          ref.isExternal ||
          ref.isFragmentOnly ||
          ref.isDynamic ||
          ref.isAbsolutePath
        ) {
          continue;
        }
        if (historicalLines.has(ref.location.line)) {
          continue;
        }
        const normalized = path.posix.normalize(ref.cleanedTarget);
        if (normalized.startsWith("..")) {
          continue;
        }
        const targetAbs = path.join(discovery.rootRealPath, normalized);
        if (!fs.existsSync(targetAbs)) {
          findings.push({
            ruleId: "DRIFT002",
            category: "drift",
            standard: "skillpeel",
            severity: config.severity,
            confidence: "confirmed",
            status: "warning",
            message: `Stale local reference '${normalized}' in '${docName}' does not exist.`,
            location: ref.location,
            evidence: [
              {
                location: ref.location,
                label: `missing target '${normalized}' in ${docName}`
              }
            ],
            suggestion: `Update or remove stale reference '${ref.rawTarget}' in '${docName}', or move legacy examples under a History/Changelog heading.`,
            meta: {
              document: docName,
              missingTarget: normalized
            }
          });
        }
      }
    }

    return findings;
  }
};
