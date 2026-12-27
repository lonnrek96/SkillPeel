import fs from "node:fs";
import type { CollectionRuleDefinition } from "../../core/engine/ruleEngine.js";
import type { EvidenceItem, Finding, SourceLocation } from "../../core/model/types.js";
import { countCostUnits } from "../../core/analysis/costEstimator.js";
import { getOrBuildSkillGraph } from "../integrity/integrityRules.js";
import { compareCodepoint, splitLinesPreserveInfo } from "../../core/utils/paths.js";

interface ParagraphBlock {
  skillId: string;
  file: string;
  startLine: number;
  normalized: string;
  snippet: string;
  units: number;
}

const NECESSARY_BOILERPLATE_RE =
  /^(?:license|copyright|mit license|apache license|all rights reserved|##\s+)/i;

function extractParagraphs(
  skillId: string,
  file: string,
  lines: string[],
  baseLine: number
): ParagraphBlock[] {
  const blocks: ParagraphBlock[] = [];
  let buf: string[] = [];
  let start = baseLine;

  const flush = () => {
    if (buf.length === 0) return;
    const raw = buf.join(" ").trim();
    const normalized = raw
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/[.,;:!?。，；：！？]/g, "");
    const units = countCostUnits(raw);
    if (units >= 12 && !NECESSARY_BOILERPLATE_RE.test(raw)) {
      blocks.push({
        skillId,
        file,
        startLine: start,
        normalized,
        snippet: raw.slice(0, 120),
        units
      });
    }
    buf = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? "").trim();
    if (line === "" || line.startsWith("#") || line.startsWith("```")) {
      flush();
      continue;
    }
    if (buf.length === 0) {
      start = baseLine + i;
    }
    buf.push(line);
  }
  flush();

  return blocks;
}

export const duplicateInstructionsRule: CollectionRuleDefinition = {
  id: "COST002",
  category: "efficiency",
  standard: "skillpeel",
  scope: "collection",
  defaultSeverity: "P3",
  summary:
    "Detects repeated instruction paragraphs across files/skills as context redundancy candidates.",
  run({ skills, config }) {
    const minUnits =
      typeof config.options["minDuplicateUnits"] === "number"
        ? config.options["minDuplicateUnits"]
        : 12;

    const allBlocks: ParagraphBlock[] = [];
    const seenFiles = new Set<string>();

    for (const skill of skills) {
      if (!skill.entryFile || skill.parseStatus === "unreadable") continue;
      if (!seenFiles.has(skill.entryFile)) {
        seenFiles.add(skill.entryFile);
        allBlocks.push(
          ...extractParagraphs(
            skill.id,
            skill.entryFile,
            skill.body.lines,
            skill.body.startLine
          )
        );
      }

      const graph = getOrBuildSkillGraph(skill);
      for (const res of skill.resources) {
        if (
          !res.isMarkdown ||
          !res.readable ||
          !graph.reachableSkillPaths.has(res.skillRelativePath)
        ) {
          continue;
        }
        if (seenFiles.has(res.relativePath)) continue;
        seenFiles.add(res.relativePath);
        try {
          const content = fs.readFileSync(res.absolutePath, "utf8");
          const { lines } = splitLinesPreserveInfo(content);
          allBlocks.push(...extractParagraphs(skill.id, res.relativePath, lines, 1));
        } catch {
          // ignore unreadable
        }
      }
    }

    const byNorm = new Map<string, ParagraphBlock[]>();
    for (const block of allBlocks) {
      if (block.units < minUnits) continue;
      const list = byNorm.get(block.normalized);
      if (list) {
        list.push(block);
      } else {
        byNorm.set(block.normalized, [block]);
      }
    }

    const findings: Finding[] = [];
    for (const blocks of byNorm.values()) {
      // Only flag when duplicated across at least two distinct files
      const distinctFiles = new Set(blocks.map((b) => b.file));
      if (distinctFiles.size < 2) continue;

      blocks.sort(
        (a, b) =>
          compareCodepoint(a.file, b.file) || a.startLine - b.startLine
      );
      const first = blocks[0]!;
      const extraCopies = blocks.length - 1;
      const wastedUnits = first.units * extraCopies;

      const evidence: EvidenceItem[] = blocks.map((b) => {
        const loc: SourceLocation = {
          file: b.file,
          line: b.startLine,
          column: 1,
          snippet: b.snippet
        };
        return { location: loc, label: `duplicate block (${b.units} units)` };
      });

      findings.push({
        ruleId: "COST002",
        category: "efficiency",
        standard: "skillpeel",
        severity: config.severity,
        confidence: "needs-review",
        status: "needs-review",
        skillId: first.skillId,
        message: `Repeated instruction paragraph (~${first.units} units) appears in ${distinctFiles.size} files (potential ~${wastedUnits} redundant units).`,
        location: evidence[0]?.location,
        evidence,
        suggestion:
          "Centralize shared instructions into a single referenced document if repetition is not intentional.",
        meta: {
          unitCount: first.units,
          occurrences: blocks.length,
          wastedUnits,
          candidateType: "trimmable-candidate"
        }
      });
    }

    return findings;
  }
};
