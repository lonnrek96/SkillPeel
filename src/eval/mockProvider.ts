import type {
  EvalCase,
  EvalProvider,
  EvalProviderResponse
} from "./types.js";

export type MockCaseHandler =
  | EvalProviderResponse
  | ((evalCase: EvalCase) => EvalProviderResponse | Promise<EvalProviderResponse>);

/**
 * Deterministic offline mock provider for SP-40..SP-46.
 * Reproduces success, failure, timeout, and cancelled runs without accounts or network access.
 * Simulation outputs never prove real model quality.
 */
export class MockEvalProvider implements EvalProvider {
  readonly id = "mock-offline";
  readonly model: string;
  readonly isSimulated = true;
  private readonly handlers: Record<string, MockCaseHandler>;

  constructor(
    handlers: Record<string, MockCaseHandler> = {},
    model = "mock-deterministic-v1"
  ) {
    this.handlers = handlers;
    this.model = model;
  }

  async execute(
    evalCase: EvalCase,
    signal?: AbortSignal
  ): Promise<EvalProviderResponse> {
    if (signal?.aborted) {
      return {
        status: "cancelled",
        selectedSkills: [],
        error: "Evaluation cancelled by AbortSignal."
      };
    }

    const custom = this.handlers[evalCase.id];
    if (custom) {
      if (typeof custom === "function") {
        return await custom(evalCase);
      }
      return custom;
    }

    // Default deterministic behavior: return expected selection if visible
    const visible = new Set(evalCase.visibleSkills);
    const picked = evalCase.expectedSelection.filter((s) => visible.has(s));
    return {
      status: "success",
      selectedSkills: picked,
      score: 1,
      usageUnits: 100,
      baselineScore: 0.5,
      baselineUsageUnits: 80,
      semanticClass: evalCase.humanReview?.verdict ?? "insufficient-evidence",
      rationale: "Mock provider deterministic response."
    };
  }
}
