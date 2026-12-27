import type { EvidenceItem, SkillRecord } from "../model/types.js";
import { compareCodepoint } from "../utils/paths.js";
import { areTriggersMutuallyExclusive } from "./triggerAnalyzer.js";

export type OverlapRelation =
  | "same-scope-same-name"
  | "cross-scope-copy"
  | "intentional-collaboration"
  | "trigger-overlap";

export interface SkillOverlapPair {
  relation: OverlapRelation;
  left: SkillRecord;
  right: SkillRecord;
  similarity: number;
  sharedTerms: string[];
  leftExclusionHints: string[];
  rightExclusionHints: string[];
  evidence: EvidenceItem[];
}

const ENGLISH_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "if",
  "in",
  "into",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "use",
  "when",
  "with",
  "skill",
  "agent"
]);

const CJK_STOPCHARS = new Set([
  "的",
  "了",
  "與",
  "和",
  "及",
  "或",
  "在",
  "為",
  "將",
  "把",
  "用",
  "以",
  "時",
  "後",
  "前",
  "中",
  "於",
  "對",
  "之",
  "是",
  "可",
  "能",
  "要",
  "須"
]);

const EXCLUSION_CLAUSE_RE =
  /(?:do not use|don't use|not for|avoid using|skip when|never use|exclude|不用於|不適用|勿用於|不要用於|排除|非用於|避免用於)[^。\n.;]*/gi;

const COLLAB_VERBS_RE =
  /(?:hand ?off|delegate|after|then|pair with|collaborat|交給|交付|交棒|交由|銜接|搭配|配合|審閱|審查|接續|轉交)/i;

export function extractExclusionClauses(text: string): string[] {
  const matches = text.match(EXCLUSION_CLAUSE_RE);
  if (!matches) return [];
  return Array.from(new Set(matches.map((m) => m.trim()))).sort(compareCodepoint);
}

/**
 * Extract normalized semantic units for zh/en overlap detection:
 * - lowercase English words (len >= 2, excluding stopwords)
 * - CJK 2-grams (bigrams) plus filtered CJK chars for short phrases
 */
export function extractOverlapFeatures(text: string): Set<string> {
  const features = new Set<string>();
  const lower = text.toLowerCase();

  // Strip exclusion clauses before measuring positive trigger overlap (supports SP-22 too!)
  const positiveText = lower.replace(EXCLUSION_CLAUSE_RE, " ");

  const enTokens = positiveText.match(/[a-z0-9]{2,}/g) ?? [];
  for (const tok of enTokens) {
    if (!ENGLISH_STOPWORDS.has(tok)) {
      features.add(tok);
    }
  }

  const cjkRuns = positiveText.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    const chars = Array.from(run).filter((ch) => !CJK_STOPCHARS.has(ch));
    for (let i = 0; i < chars.length - 1; i += 1) {
      features.add(`${chars[i]}${chars[i + 1]}`);
    }
    if (chars.length === 1 && chars[0]) {
      features.add(chars[0]);
    }
  }

  return features;
}

function getSkillName(skill: SkillRecord): string | null {
  const raw = skill.frontmatter.data?.["name"];
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;
}

function getSkillDescription(skill: SkillRecord): string {
  const raw = skill.frontmatter.data?.["description"];
  return typeof raw === "string" ? raw.trim() : "";
}

function buildPairEvidence(left: SkillRecord, right: SkillRecord): EvidenceItem[] {
  const items: EvidenceItem[] = [];
  const pushSkill = (s: SkillRecord) => {
    const nameField = s.frontmatter.fields["name"];
    const descField = s.frontmatter.fields["description"];
    if (nameField) {
      items.push({ location: nameField.location, label: `${s.id} name` });
    } else if (s.entryFile) {
      items.push({
        location: { file: s.entryFile, line: 1, column: 1 },
        label: `${s.id} entry`
      });
    }
    if (descField) {
      items.push({ location: descField.location, label: `${s.id} description` });
    }
  };
  pushSkill(left);
  pushSkill(right);
  return items;
}

function mentionsOtherSkill(text: string, otherName: string): boolean {
  if (!otherName || otherName.length < 2) return false;
  const escaped = otherName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[^a-zA-Z0-9_-])${escaped}(?:$|[^a-zA-Z0-9_-])`, "i");
  return re.test(text);
}

export function analyzeSkillOverlaps(
  skills: SkillRecord[],
  similarityThreshold = 0.35
): SkillOverlapPair[] {
  const ordered = skills
    .filter((s) => s.entryFile !== null && s.parseStatus === "ok")
    .slice()
    .sort((a, b) => compareCodepoint(a.id, b.id));

  const pairs: SkillOverlapPair[] = [];

  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      const left = ordered[i]!;
      const right = ordered[j]!;
      const leftName = getSkillName(left) ?? left.dirName;
      const rightName = getSkillName(right) ?? right.dirName;
      const leftDesc = getSkillDescription(left);
      const rightDesc = getSkillDescription(right);
      const sameScope = left.scope === right.scope;

      const leftExcl = extractExclusionClauses(leftDesc);
      const rightExcl = extractExclusionClauses(rightDesc);
      const evidence = buildPairEvidence(left, right);

      // 1. Same name
      if (leftName === rightName) {
        pairs.push({
          relation: sameScope ? "same-scope-same-name" : "cross-scope-copy",
          left,
          right,
          similarity: 1,
          sharedTerms: [leftName],
          leftExclusionHints: leftExcl,
          rightExclusionHints: rightExcl,
          evidence
        });
        continue;
      }

      // 2. Intentional collaboration (explicitly references the sibling skill name)
      const leftMentionsRight = mentionsOtherSkill(leftDesc, rightName);
      const rightMentionsLeft = mentionsOtherSkill(rightDesc, leftName);
      if (
        (leftMentionsRight && rightMentionsLeft) ||
        ((leftMentionsRight || rightMentionsLeft) &&
          (COLLAB_VERBS_RE.test(leftDesc) || COLLAB_VERBS_RE.test(rightDesc)))
      ) {
        pairs.push({
          relation: "intentional-collaboration",
          left,
          right,
          similarity: 0,
          sharedTerms: [leftName, rightName].sort(compareCodepoint),
          leftExclusionHints: leftExcl,
          rightExclusionHints: rightExcl,
          evidence
        });
        continue;
      }

      // 3. Description trigger overlap (same visible scope)
      if (!sameScope || !leftDesc || !rightDesc) {
        continue;
      }

      // SP-22: If positive/negative exclusion conditions are mutually exclusive, do not flag conflict
      if (areTriggersMutuallyExclusive(leftDesc, rightDesc)) {
        continue;
      }

      const leftFeatures = extractOverlapFeatures(leftDesc);
      const rightFeatures = extractOverlapFeatures(rightDesc);
      if (leftFeatures.size === 0 || rightFeatures.size === 0) {
        continue;
      }

      const shared: string[] = [];
      for (const feat of leftFeatures) {
        if (rightFeatures.has(feat)) {
          shared.push(feat);
        }
      }
      shared.sort(compareCodepoint);

      const minSize = Math.min(leftFeatures.size, rightFeatures.size);
      const unionSize = leftFeatures.size + rightFeatures.size - shared.length;
      const jaccard = unionSize > 0 ? shared.length / unionSize : 0;
      const overlapCoeff = minSize > 0 ? shared.length / minSize : 0;
      const score = Math.max(jaccard, overlapCoeff * 0.85);

      if (shared.length >= 2 && score >= similarityThreshold) {
        pairs.push({
          relation: "trigger-overlap",
          left,
          right,
          similarity: Number(score.toFixed(3)),
          sharedTerms: shared,
          leftExclusionHints: leftExcl,
          rightExclusionHints: rightExcl,
          evidence
        });
      }
    }
  }

  return pairs;
}
