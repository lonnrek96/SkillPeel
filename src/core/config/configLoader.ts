import fs from "node:fs";
import path from "node:path";
import type { Severity } from "../model/types.js";
import type { SkillPeelConfig } from "./config.js";

const VALID_SEVERITIES = new Set<Severity>(["P0", "P1", "P2", "P3"]);
const DEFAULT_CONFIG_FILENAMES = [".skillpeelrc.json", "skillpeel.config.json"];

export class InvalidConfigError extends Error {
  readonly filePath: string;

  constructor(filePath: string, message: string) {
    super(`Invalid SkillPeel config '${filePath}': ${message}`);
    this.name = "InvalidConfigError";
    this.filePath = filePath;
  }
}

export function validateConfigObject(
  raw: unknown,
  filePath: string
): SkillPeelConfig {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new InvalidConfigError(filePath, "Top-level config must be a JSON object.");
  }

  const obj = raw as Record<string, unknown>;
  const allowedTopKeys = new Set(["rules", "onlyRules", "ignorePaths", "failOnEmpty"]);
  for (const key of Object.keys(obj)) {
    if (!allowedTopKeys.has(key)) {
      throw new InvalidConfigError(filePath, `Unknown config key '${key}'.`);
    }
  }

  const config: SkillPeelConfig = {};

  if (obj["failOnEmpty"] !== undefined) {
    if (typeof obj["failOnEmpty"] !== "boolean") {
      throw new InvalidConfigError(filePath, "'failOnEmpty' must be a boolean.");
    }
    config.failOnEmpty = obj["failOnEmpty"];
  }

  if (obj["onlyRules"] !== undefined) {
    if (
      !Array.isArray(obj["onlyRules"]) ||
      !obj["onlyRules"].every((x) => typeof x === "string" && x.trim() !== "")
    ) {
      throw new InvalidConfigError(
        filePath,
        "'onlyRules' must be an array of non-empty rule ID strings."
      );
    }
    config.onlyRules = obj["onlyRules"] as string[];
  }

  if (obj["ignorePaths"] !== undefined) {
    if (
      !Array.isArray(obj["ignorePaths"]) ||
      !obj["ignorePaths"].every((x) => typeof x === "string")
    ) {
      throw new InvalidConfigError(
        filePath,
        "'ignorePaths' must be an array of relative path prefixes."
      );
    }
    config.ignorePaths = obj["ignorePaths"] as string[];
  }

  if (obj["rules"] !== undefined) {
    if (
      obj["rules"] === null ||
      typeof obj["rules"] !== "object" ||
      Array.isArray(obj["rules"])
    ) {
      throw new InvalidConfigError(filePath, "'rules' must be an object.");
    }
    const rulesOut: NonNullable<SkillPeelConfig["rules"]> = {};
    for (const [ruleId, val] of Object.entries(
      obj["rules"] as Record<string, unknown>
    )) {
      if (typeof val === "boolean") {
        rulesOut[ruleId] = val;
        continue;
      }
      if (val === null || typeof val !== "object" || Array.isArray(val)) {
        throw new InvalidConfigError(
          filePath,
          `Rule config for '${ruleId}' must be a boolean or object.`
        );
      }
      const rObj = val as Record<string, unknown>;
      if (rObj["enabled"] !== undefined && typeof rObj["enabled"] !== "boolean") {
        throw new InvalidConfigError(
          filePath,
          `Rule '${ruleId}.enabled' must be a boolean.`
        );
      }
      if (
        rObj["severity"] !== undefined &&
        (typeof rObj["severity"] !== "string" ||
          !VALID_SEVERITIES.has(rObj["severity"] as Severity))
      ) {
        throw new InvalidConfigError(
          filePath,
          `Rule '${ruleId}.severity' must be one of P0, P1, P2, P3.`
        );
      }
      if (
        rObj["options"] !== undefined &&
        (rObj["options"] === null ||
          typeof rObj["options"] !== "object" ||
          Array.isArray(rObj["options"]))
      ) {
        throw new InvalidConfigError(
          filePath,
          `Rule '${ruleId}.options' must be an object.`
        );
      }
      rulesOut[ruleId] = {
        enabled: rObj["enabled"] as boolean | undefined,
        severity: rObj["severity"] as Severity | undefined,
        options: rObj["options"] as Record<string, unknown> | undefined
      };
    }
    config.rules = rulesOut;
  }

  return config;
}

export function loadConfigFile(configPath: string): SkillPeelConfig {
  let rawText: string;
  try {
    rawText = fs.readFileSync(configPath, "utf8");
  } catch (err) {
    throw new InvalidConfigError(
      configPath,
      err instanceof Error ? err.message : String(err)
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new InvalidConfigError(
      configPath,
      `Malformed JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  return validateConfigObject(parsed, configPath);
}

export function discoverConfigInDir(dirPath: string): {
  config: SkillPeelConfig | null;
  configPath: string | null;
} {
  for (const name of DEFAULT_CONFIG_FILENAMES) {
    const candidate = path.join(dirPath, name);
    if (fs.existsSync(candidate)) {
      return { config: loadConfigFile(candidate), configPath: candidate };
    }
  }
  return { config: null, configPath: null };
}
