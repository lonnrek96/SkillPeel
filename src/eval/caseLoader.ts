import crypto from "node:crypto";
import fs from "node:fs";
import type { EvalCase, EvalCaseMode } from "./types.js";

const VALID_MODES = new Set<EvalCaseMode>([
  "implicit-positive",
  "negative",
  "explicit-mention",
  "competition",
  "paired-ab",
  "semantic-conflict"
]);

const VALID_JUDGMENTS = new Set([
  "exact-set",
  "rubric-score",
  "semantic-review"
]);

export class EvalCaseValidationError extends Error {
  readonly caseIndex: number;
  readonly field: string;

  constructor(caseIndex: number, field: string, message: string) {
    super(`Eval case [${caseIndex}] field '${field}': ${message}`);
    this.name = "EvalCaseValidationError";
    this.caseIndex = caseIndex;
    this.field = field;
  }
}

export function validateEvalCases(raw: unknown): EvalCase[] {
  if (!Array.isArray(raw)) {
    throw new EvalCaseValidationError(-1, "root", "Eval suite must be a JSON array.");
  }

  const seenIds = new Set<string>();
  const validated: EvalCase[] = [];

  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new EvalCaseValidationError(i, "case", "Must be a JSON object.");
    }
    const obj = item as Record<string, unknown>;

    if (typeof obj["id"] !== "string" || obj["id"].trim() === "") {
      throw new EvalCaseValidationError(i, "id", "Required non-empty string.");
    }
    if (seenIds.has(obj["id"])) {
      throw new EvalCaseValidationError(i, "id", `Duplicate case id '${obj["id"]}'.`);
    }
    seenIds.add(obj["id"]);

    if (typeof obj["mode"] !== "string" || !VALID_MODES.has(obj["mode"] as EvalCaseMode)) {
      throw new EvalCaseValidationError(i, "mode", `Unsupported mode '${String(obj["mode"])}'.`);
    }
    if (typeof obj["prompt"] !== "string" || obj["prompt"].trim() === "") {
      throw new EvalCaseValidationError(i, "prompt", "Required non-empty string.");
    }
    if (!Array.isArray(obj["visibleSkills"]) || !obj["visibleSkills"].every((s) => typeof s === "string")) {
      throw new EvalCaseValidationError(i, "visibleSkills", "Must be an array of skill names.");
    }
    if (!Array.isArray(obj["expectedSelection"]) || !obj["expectedSelection"].every((s) => typeof s === "string")) {
      throw new EvalCaseValidationError(i, "expectedSelection", "Must be an array of expected skill names.");
    }
    if (typeof obj["judgmentMethod"] !== "string" || !VALID_JUDGMENTS.has(obj["judgmentMethod"])) {
      throw new EvalCaseValidationError(i, "judgmentMethod", `Unsupported judgmentMethod '${String(obj["judgmentMethod"])}'.`);
    }

    validated.push(item as EvalCase);
  }

  return validated;
}

export function loadEvalCasesFile(filePath: string): EvalCase[] {
  const rawText = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(rawText) as unknown;
  return validateEvalCases(parsed);
}

export function computeCaseSetDigest(cases: EvalCase[]): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(cases), "utf8")
    .digest("hex")
    .slice(0, 16);
}
