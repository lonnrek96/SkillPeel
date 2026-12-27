import { compareCodepoint } from "../utils/paths.js";

export interface TriggerAnalysis {
  positiveTerms: string[];
  negativeTerms: string[];
  exclusionClauses: string[];
}

const EXCLUSION_SPLIT_RE =
  /(?:do not use|don't use|not for|avoid using|skip when|never use|exclude|不用於|不適用|勿用於|不要用於|排除|非用於|避免用於|不處理)[^。\n.;]*/gi;

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "if",
  "in", "into", "is", "it", "of", "on", "or", "that", "the", "this", "to",
  "use", "when", "with", "only", "just", "skill", "agent", "not", "do", "don"
]);

const CJK_STOP = new Set([
  "的", "了", "與", "和", "及", "或", "在", "為", "將", "把", "用", "以",
  "時", "後", "前", "中", "於", "對", "之", "是", "可", "能", "要", "須",
  "僅", "只", "不", "勿", "非", "於"
]);

function tokenizeTerms(text: string): string[] {
  const out = new Set<string>();
  const lower = text.toLowerCase();

  for (const tok of lower.match(/[a-z0-9]{2,}/g) ?? []) {
    if (!STOPWORDS.has(tok)) out.add(tok);
  }
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) ?? []) {
    const chars = Array.from(run).filter((c) => !CJK_STOP.has(c));
    for (let i = 0; i < chars.length - 1; i += 1) {
      out.add(`${chars[i]}${chars[i + 1]}`);
    }
    if (chars.length === 1 && chars[0]) out.add(chars[0]);
  }
  return Array.from(out).sort(compareCodepoint);
}

/**
 * Analyze Chinese and English trigger text into positive terms, negative/excluded terms,
 * and explicit exclusion clauses (SP-22).
 */
export function analyzeTriggerConditions(text: string): TriggerAnalysis {
  const exclusionClauses = Array.from(
    new Set((text.match(EXCLUSION_SPLIT_RE) ?? []).map((s) => s.trim()))
  ).sort(compareCodepoint);

  const negativeTerms = tokenizeTerms(exclusionClauses.join(" "));
  const positiveText = text.replace(EXCLUSION_SPLIT_RE, " ");
  const positiveTerms = tokenizeTerms(positiveText);

  return { positiveTerms, negativeTerms, exclusionClauses };
}

/**
 * Returns true if the shared positive terms of one skill are explicitly excluded by the other.
 */
export function areTriggersMutuallyExclusive(
  leftDesc: string,
  rightDesc: string
): boolean {
  return mutuallyExclusiveConditions(
    analyzeTriggerConditions(leftDesc), analyzeTriggerConditions(rightDesc)
  );
}

export function mutuallyExclusiveConditions(
  left: TriggerAnalysis,
  right: TriggerAnalysis
): boolean {
  const leftNeg = new Set(left.negativeTerms);
  const rightNeg = new Set(right.negativeTerms);

  const leftExcludesRight = right.positiveTerms.some((t) => leftNeg.has(t));
  const rightExcludesLeft = left.positiveTerms.some((t) => rightNeg.has(t));

  if (!leftExcludesRight && !rightExcludesLeft) {
    return false;
  }

  // Ensure positive overlap isn't overwhelmingly identical despite exclusion
  const leftPos = new Set(left.positiveTerms);
  const sharedPos = right.positiveTerms.filter((t) => leftPos.has(t));
  const minPos = Math.min(left.positiveTerms.length, right.positiveTerms.length);
  const posRatio = minPos > 0 ? sharedPos.length / minPos : 0;

  return posRatio < 0.7;
}
