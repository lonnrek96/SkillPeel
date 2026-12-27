import crypto from "node:crypto";
import type { Finding } from "../model/types.js";

/**
 * Compute stable, line-number-independent fingerprints for findings (SP-26).
 * Inserting blank lines does not alter the fingerprint, while two distinct
 * occurrences of the same rule in the same file receive distinct occurrence slots.
 */
export function assignStableFingerprints(findings: Finding[]): Finding[] {
  const occurrenceCounters = new Map<string, number>();

  return findings.map((finding) => {
    const file = finding.location?.file ?? "";
    const normalizedSnippet = (finding.location?.snippet ?? "")
      .trim()
      .replace(/\s+/g, " ");
    const semanticKey = [
      finding.ruleId,
      finding.skillId ?? "",
      file,
      normalizedSnippet,
      finding.message
    ].join("|");

    const occurrence = occurrenceCounters.get(semanticKey) ?? 0;
    occurrenceCounters.set(semanticKey, occurrence + 1);

    const hash = crypto
      .createHash("sha256")
      .update(`${semanticKey}#${occurrence}`, "utf8")
      .digest("hex")
      .slice(0, 24);

    return {
      ...finding,
      fingerprint: `sp1:${hash}`
    };
  });
}
