export type EvalCaseMode =
  | "implicit-positive"
  | "negative"
  | "explicit-mention"
  | "competition"
  | "paired-ab"
  | "semantic-conflict";

export type TrialStatus = "success" | "failure" | "timeout" | "cancelled";

export interface EvalCase {
  id: string;
  mode: EvalCaseMode;
  prompt: string;
  visibleSkills: string[];
  unavailableSkills?: string[];
  expectedSelection: string[];
  /** For explicit-mention: the skill explicitly named by the user */
  mentionedSkill?: string;
  /** For competition: whether selecting multiple collaborating skills is expected */
  collaborationExpected?: boolean;
  /** For paired-ab: rubric identifier */
  rubric?: string;
  judgmentMethod: "exact-set" | "rubric-score" | "semantic-review";
  /** For semantic-conflict: pair evidence & optional human review */
  pairSources?: { left: string; right: string };
  humanReview?: {
    verdict: "contradiction" | "complementary" | "insufficient-evidence";
    note?: string;
  };
}

export interface EvalProviderResponse {
  status: TrialStatus;
  selectedSkills: string[];
  score?: number;
  usageUnits?: number;
  /** For paired-ab control run without skill */
  baselineScore?: number;
  baselineUsageUnits?: number;
  /** For semantic-conflict classification */
  semanticClass?: "contradiction" | "complementary" | "insufficient-evidence";
  rationale?: string;
  error?: string;
}

export interface EvalProvider {
  readonly id: string;
  readonly model: string;
  readonly isSimulated: boolean;
  execute(evalCase: EvalCase, signal?: AbortSignal): Promise<EvalProviderResponse>;
}

export interface EvalCaseResult {
  caseId: string;
  mode: EvalCaseMode;
  status: TrialStatus;
  passed: boolean;
  classification: string;
  expectedSelection: string[];
  actualSelection: string[];
  candidateSet: string[];
  comparable: boolean;
  pairedDelta?: { qualityDelta: number; usageDelta: number };
  semanticAssessment?: {
    verdict: "contradiction" | "complementary" | "insufficient-evidence";
    sources: { left: string; right: string };
    rationale: string;
    humanReview?: EvalCase["humanReview"];
  };
  error?: string;
}

export interface EvalSummaryReport {
  schemaVersion: string;
  providerId: string;
  model: string;
  isSimulated: boolean;
  simulationNotice: string | null;
  caseSetDigest: string;
  environment: { nodeVersion: string; platform: string };
  trialsPerCase: number;
  totals: {
    casesTotal: number;
    trialsTotal: number;
    passed: number;
    failed: number;
    incomplete: number;
  };
  byMode: {
    implicitPositive: { correct: number; missed: number; wrong: number; incomplete: number };
    negative: { correctReject: number; falseTriggered: number; falseTriggerRate: number; incomplete: number };
    explicitMention: {
      availableTotal: number;
      availableMatched: number;
      unavailableTotal: number;
      unavailableHandled: number;
    };
    competition: { matched: number; mismatched: number; incomplete: number };
    pairedAb: { comparable: number; incomparable: number; avgQualityDelta: number };
    semanticConflict: {
      contradiction: number;
      complementary: number;
      insufficientEvidence: number;
    };
  };
  results: EvalCaseResult[];
}
