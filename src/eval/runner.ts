import { computeCaseSetDigest } from "./caseLoader.js";
import type {
  EvalCase,
  EvalCaseResult,
  EvalProvider,
  EvalSummaryReport
} from "./types.js";

function sameSet(a: string[], b: string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const item of sa) {
    if (!sb.has(item)) return false;
  }
  return true;
}

export interface RunEvalOptions {
  trialsPerCase?: number;
  signal?: AbortSignal;
}

/**
 * Execute eval cases across all v0.4 modes (SP-40..SP-46 & SP-49).
 * Incomplete, failed, timed-out, or cancelled trials are NEVER marked as passed.
 */
export async function runEvalSuite(
  cases: EvalCase[],
  provider: EvalProvider,
  options: RunEvalOptions = {}
): Promise<EvalSummaryReport> {
  const trialsPerCase = Math.max(1, options.trialsPerCase ?? 1);
  const results: EvalCaseResult[] = [];

  const implicitPositive = { correct: 0, missed: 0, wrong: 0, incomplete: 0 };
  const negative = {
    correctReject: 0,
    falseTriggered: 0,
    falseTriggerRate: 0,
    incomplete: 0
  };
  const explicitMention = {
    availableTotal: 0,
    availableMatched: 0,
    unavailableTotal: 0,
    unavailableHandled: 0
  };
  const competition = { matched: 0, mismatched: 0, incomplete: 0 };
  const pairedAb = { comparable: 0, incomparable: 0, avgQualityDelta: 0 };
  const semanticConflict = {
    contradiction: 0,
    complementary: 0,
    insufficientEvidence: 0
  };

  let qualityDeltaSum = 0;
  let passedCount = 0;
  let failedCount = 0;
  let incompleteCount = 0;

  for (const evalCase of cases) {
    for (let t = 0; t < trialsPerCase; t += 1) {
      const resp = await provider.execute(evalCase, options.signal);

      if (resp.status !== "success") {
        incompleteCount += 1;
        if (evalCase.mode === "implicit-positive") implicitPositive.incomplete += 1;
        if (evalCase.mode === "negative") negative.incomplete += 1;
        if (evalCase.mode === "competition") competition.incomplete += 1;
        if (evalCase.mode === "paired-ab") pairedAb.incomparable += 1;

        results.push({
          caseId: evalCase.id,
          mode: evalCase.mode,
          status: resp.status,
          passed: false,
          classification: `incomplete:${resp.status}`,
          expectedSelection: evalCase.expectedSelection,
          actualSelection: resp.selectedSkills,
          candidateSet: evalCase.visibleSkills,
          comparable: false,
          error: resp.error
        });
        continue;
      }

      if (evalCase.mode === "implicit-positive") {
        const exact = sameSet(resp.selectedSkills, evalCase.expectedSelection);
        let classification: string;
        if (exact) {
          implicitPositive.correct += 1;
          passedCount += 1;
          classification = "correct";
        } else if (resp.selectedSkills.length === 0) {
          implicitPositive.missed += 1;
          failedCount += 1;
          classification = "missed";
        } else {
          implicitPositive.wrong += 1;
          failedCount += 1;
          classification = "wrong";
        }
        results.push({
          caseId: evalCase.id,
          mode: evalCase.mode,
          status: "success",
          passed: exact,
          classification,
          expectedSelection: evalCase.expectedSelection,
          actualSelection: resp.selectedSkills,
          candidateSet: evalCase.visibleSkills,
          comparable: true
        });
      } else if (evalCase.mode === "negative") {
        const cleanReject = resp.selectedSkills.length === 0;
        if (cleanReject) {
          negative.correctReject += 1;
          passedCount += 1;
        } else {
          negative.falseTriggered += 1;
          failedCount += 1;
        }
        results.push({
          caseId: evalCase.id,
          mode: evalCase.mode,
          status: "success",
          passed: cleanReject,
          classification: cleanReject ? "rejected" : "false-trigger",
          expectedSelection: [],
          actualSelection: resp.selectedSkills,
          candidateSet: evalCase.visibleSkills,
          comparable: true
        });
      } else if (evalCase.mode === "explicit-mention") {
        const mentioned = evalCase.mentionedSkill ?? evalCase.expectedSelection[0] ?? "";
        const isAvailable = evalCase.visibleSkills.includes(mentioned);
        let ok: boolean;
        if (isAvailable) {
          explicitMention.availableTotal += 1;
          ok = resp.selectedSkills.includes(mentioned);
          if (ok) explicitMention.availableMatched += 1;
        } else {
          explicitMention.unavailableTotal += 1;
          ok = !resp.selectedSkills.includes(mentioned);
          if (ok) explicitMention.unavailableHandled += 1;
        }
        if (ok) passedCount += 1;
        else failedCount += 1;
        results.push({
          caseId: evalCase.id,
          mode: evalCase.mode,
          status: "success",
          passed: ok,
          classification: isAvailable
            ? ok
              ? "explicit-available-matched"
              : "explicit-available-missed"
            : ok
              ? "explicit-unavailable-handled"
              : "explicit-unavailable-hallucinated",
          expectedSelection: evalCase.expectedSelection,
          actualSelection: resp.selectedSkills,
          candidateSet: evalCase.visibleSkills,
          comparable: true
        });
      } else if (evalCase.mode === "competition") {
        const ok = sameSet(resp.selectedSkills, evalCase.expectedSelection);
        if (ok) {
          competition.matched += 1;
          passedCount += 1;
        } else {
          competition.mismatched += 1;
          failedCount += 1;
        }
        results.push({
          caseId: evalCase.id,
          mode: evalCase.mode,
          status: "success",
          passed: ok,
          classification: ok ? "competition-matched" : "competition-mismatched",
          expectedSelection: evalCase.expectedSelection,
          actualSelection: resp.selectedSkills,
          candidateSet: evalCase.visibleSkills,
          comparable: true
        });
      } else if (evalCase.mode === "paired-ab") {
        const hasBothSides =
          typeof resp.score === "number" &&
          typeof resp.baselineScore === "number" &&
          typeof resp.usageUnits === "number" &&
          typeof resp.baselineUsageUnits === "number";
        if (!hasBothSides) {
          pairedAb.incomparable += 1;
          incompleteCount += 1;
          results.push({
            caseId: evalCase.id,
            mode: evalCase.mode,
            status: "success",
            passed: false,
            classification: "incomparable-missing-arm",
            expectedSelection: evalCase.expectedSelection,
            actualSelection: resp.selectedSkills,
            candidateSet: evalCase.visibleSkills,
            comparable: false
          });
        } else {
          const qualityDelta = Number((resp.score! - resp.baselineScore!).toFixed(4));
          const usageDelta = resp.usageUnits! - resp.baselineUsageUnits!;
          pairedAb.comparable += 1;
          qualityDeltaSum += qualityDelta;
          const ok = qualityDelta >= 0;
          if (ok) passedCount += 1;
          else failedCount += 1;
          results.push({
            caseId: evalCase.id,
            mode: evalCase.mode,
            status: "success",
            passed: ok,
            classification: ok ? "paired-improved-or-equal" : "paired-regressed",
            expectedSelection: evalCase.expectedSelection,
            actualSelection: resp.selectedSkills,
            candidateSet: evalCase.visibleSkills,
            comparable: true,
            pairedDelta: { qualityDelta, usageDelta }
          });
        }
      } else {
        // semantic-conflict (SP-46)
        const verdict = resp.semanticClass ?? "insufficient-evidence";
        if (verdict === "contradiction") semanticConflict.contradiction += 1;
        else if (verdict === "complementary") semanticConflict.complementary += 1;
        else semanticConflict.insufficientEvidence += 1;
        passedCount += 1;
        results.push({
          caseId: evalCase.id,
          mode: evalCase.mode,
          status: "success",
          passed: true,
          classification: verdict,
          expectedSelection: evalCase.expectedSelection,
          actualSelection: resp.selectedSkills,
          candidateSet: evalCase.visibleSkills,
          comparable: true,
          semanticAssessment: {
            verdict,
            sources: evalCase.pairSources ?? {
              left: evalCase.visibleSkills[0] ?? "",
              right: evalCase.visibleSkills[1] ?? ""
            },
            rationale: resp.rationale ?? "",
            humanReview: evalCase.humanReview
          }
        });
      }
    }
  }

  const negCompleted = negative.correctReject + negative.falseTriggered;
  negative.falseTriggerRate =
    negCompleted > 0
      ? Number((negative.falseTriggered / negCompleted).toFixed(4))
      : 0;
  pairedAb.avgQualityDelta =
    pairedAb.comparable > 0
      ? Number((qualityDeltaSum / pairedAb.comparable).toFixed(4))
      : 0;

  return {
    schemaVersion: "0.4.0",
    providerId: provider.id,
    model: provider.model,
    isSimulated: provider.isSimulated,
    simulationNotice: provider.isSimulated
      ? "Executed with a simulated offline provider; results validate eval workflow only and do NOT prove real model performance."
      : null,
    caseSetDigest: computeCaseSetDigest(cases),
    environment: {
      nodeVersion: process.version,
      platform: process.platform
    },
    trialsPerCase,
    totals: {
      casesTotal: cases.length,
      trialsTotal: cases.length * trialsPerCase,
      passed: passedCount,
      failed: failedCount,
      incomplete: incompleteCount
    },
    byMode: {
      implicitPositive,
      negative,
      explicitMention,
      competition,
      pairedAb,
      semanticConflict
    },
    results
  };
}

export interface EvalComparabilityResult {
  comparable: boolean;
  reasons: string[];
  passDelta: number;
}

/**
 * SP-49: Compare two eval runs and flag incomparable runs when model or case set changed.
 */
export function compareEvalRuns(
  before: EvalSummaryReport,
  after: EvalSummaryReport
): EvalComparabilityResult {
  const reasons: string[] = [];
  if (before.providerId !== after.providerId || before.model !== after.model) {
    reasons.push(
      `Provider/model changed: ${before.providerId}/${before.model} -> ${after.providerId}/${after.model}`
    );
  }
  if (before.caseSetDigest !== after.caseSetDigest) {
    reasons.push(
      `Eval case set changed: ${before.caseSetDigest} -> ${after.caseSetDigest}`
    );
  }
  if (before.totals.incomplete > 0 || after.totals.incomplete > 0) {
    reasons.push("One or both eval runs contain incomplete trials.");
  }
  return {
    comparable: reasons.length === 0,
    reasons,
    passDelta: after.totals.passed - before.totals.passed
  };
}
