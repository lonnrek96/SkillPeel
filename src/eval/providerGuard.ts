export interface ProviderConsentConfig {
  /** Must be explicitly set to true by user authorization; defaults to false (SP-48). */
  enabled: boolean;
  /** Offline lock: when true, all outbound calls are strictly blocked. */
  offlineMode: boolean;
  provider?: string;
  approvedCaseIds?: string[];
  dataScope?: string;
  maxRounds?: number;
  maxCostUsd?: number;
}

export interface GuardDecision {
  allowed: boolean;
  reason?: string;
}

export interface OutboundCallRequest {
  provider: string;
  caseId: string;
  estimatedCostUsd: number;
}

/**
 * SP-48: Privacy, authorization, offline, and cost ceiling guard for optional model providers.
 * Disabled by default; blocks unauthorized, over-budget, over-round, and offline calls before any transport runs.
 */
export class ModelProviderGuard {
  private readonly config: ProviderConsentConfig;
  private roundsUsed = 0;
  private spentUsd = 0;

  constructor(config: Partial<ProviderConsentConfig> = {}) {
    this.config = {
      enabled: config.enabled ?? false,
      offlineMode: config.offlineMode ?? true,
      provider: config.provider,
      approvedCaseIds: config.approvedCaseIds,
      dataScope: config.dataScope,
      maxRounds: config.maxRounds,
      maxCostUsd: config.maxCostUsd
    };
  }

  checkBeforeCall(req: OutboundCallRequest): GuardDecision {
    if (!this.config.enabled) {
      return {
        allowed: false,
        reason: "External model evaluation is disabled by default (enabled=false)."
      };
    }
    if (this.config.offlineMode) {
      return {
        allowed: false,
        reason: "Offline mode is active; outbound model calls are blocked."
      };
    }
    if (!this.config.provider || this.config.provider !== req.provider) {
      return {
        allowed: false,
        reason: `Provider '${req.provider}' is not explicitly authorized.`
      };
    }
    if (!this.config.dataScope || this.config.dataScope.trim() === "") {
      return {
        allowed: false,
        reason: "Explicit dataScope confirmation is required before sending any content."
      };
    }
    if (
      !this.config.approvedCaseIds ||
      !this.config.approvedCaseIds.includes(req.caseId)
    ) {
      return {
        allowed: false,
        reason: `Case '${req.caseId}' is not in approvedCaseIds.`
      };
    }
    if (
      typeof this.config.maxRounds !== "number" ||
      this.roundsUsed + 1 > this.config.maxRounds
    ) {
      return {
        allowed: false,
        reason: `Round limit exceeded (${this.roundsUsed}/${this.config.maxRounds ?? 0}).`
      };
    }
    if (
      typeof this.config.maxCostUsd !== "number" ||
      this.spentUsd + req.estimatedCostUsd > this.config.maxCostUsd
    ) {
      return {
        allowed: false,
        reason: `Cost ceiling exceeded (projected $${(this.spentUsd + req.estimatedCostUsd).toFixed(4)} > limit $${this.config.maxCostUsd ?? 0}).`
      };
    }
    return { allowed: true };
  }

  async invokeGuarded<T>(
    req: OutboundCallRequest,
    transport: () => Promise<T>
  ): Promise<{ sent: boolean; result?: T; blockedReason?: string }> {
    const decision = this.checkBeforeCall(req);
    if (!decision.allowed) {
      return { sent: false, blockedReason: decision.reason };
    }
    this.roundsUsed += 1;
    this.spentUsd += req.estimatedCostUsd;
    const result = await transport();
    return { sent: true, result };
  }

  getUsage(): { roundsUsed: number; spentUsd: number } {
    return { roundsUsed: this.roundsUsed, spentUsd: Number(this.spentUsd.toFixed(6)) };
  }
}
