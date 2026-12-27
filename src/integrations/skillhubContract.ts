import type { ScanReport } from "../core/model/types.js";
import type { SnapshotDiff } from "../core/tracking/diff.js";

export const SKILLHUB_CONTRACT_VERSION = "1.0.0";
export const SUPPORTED_CONTRACT_MAJOR = 1;

export class IncompatibleContractError extends Error {
  readonly receivedVersion: string;

  constructor(receivedVersion: string, message: string) {
    super(message);
    this.name = "IncompatibleContractError";
    this.receivedVersion = receivedVersion;
  }
}

export interface SkillHubContractEnvelope {
  contractVersion: string;
  producer: "skillpeel";
  report: ScanReport;
  diff?: SnapshotDiff;
}

export function buildSkillHubContractEnvelope(
  report: ScanReport,
  diff?: SnapshotDiff
): SkillHubContractEnvelope {
  return {
    contractVersion: SKILLHUB_CONTRACT_VERSION,
    producer: "skillpeel",
    report,
    ...(diff ? { diff } : {})
  };
}

/**
 * Consumer-side contract reader (SP-36):
 * Verifies version compatibility and gives a clear error when major versions diverge.
 */
export function parseSkillHubContractEnvelope(
  rawJson: string
): SkillHubContractEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new IncompatibleContractError(
      "unknown",
      `Malformed contract JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new IncompatibleContractError(
      "unknown",
      "SkillHub contract payload must be a JSON object."
    );
  }

  const obj = parsed as Record<string, unknown>;
  const ver = obj["contractVersion"];
  if (typeof ver !== "string" || !/^\d+\.\d+\.\d+$/.test(ver)) {
    throw new IncompatibleContractError(
      String(ver ?? "missing"),
      `Invalid or missing contractVersion '${String(ver ?? "")}'. Expected semver (e.g. ${SKILLHUB_CONTRACT_VERSION}).`
    );
  }

  const major = Number(ver.split(".")[0]);
  if (major !== SUPPORTED_CONTRACT_MAJOR) {
    throw new IncompatibleContractError(
      ver,
      `Incompatible SkillHub contract major version '${ver}'. This consumer supports major version ${SUPPORTED_CONTRACT_MAJOR}.x.`
    );
  }

  if (obj["producer"] !== "skillpeel" || !obj["report"]) {
    throw new IncompatibleContractError(
      ver,
      "Contract envelope is missing required 'producer' or 'report' payload."
    );
  }

  return parsed as SkillHubContractEnvelope;
}
