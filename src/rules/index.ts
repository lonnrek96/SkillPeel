import type { RuleDefinition } from "../core/engine/ruleEngine.js";
import { conflictRules } from "./conflict/conflictRules.js";
import { crossDocConsistencyRule } from "./drift/crossDocRules.js";
import { driftRules } from "./drift/driftRules.js";
import { efficiencyRules } from "./efficiency/costRules.js";
import { duplicateInstructionsRule } from "./efficiency/redundancyRules.js";
import { integrityRules } from "./integrity/integrityRules.js";
import { structureRules } from "./structure/structureRules.js";

export function getDefaultRules(): RuleDefinition[] {
  return [
    ...structureRules,
    ...integrityRules,
    ...efficiencyRules,
    duplicateInstructionsRule,
    ...conflictRules,
    ...driftRules,
    crossDocConsistencyRule
  ];
}

export { structureRules } from "./structure/structureRules.js";
export { integrityRules } from "./integrity/integrityRules.js";
export { efficiencyRules } from "./efficiency/costRules.js";
export { duplicateInstructionsRule } from "./efficiency/redundancyRules.js";
export { conflictRules } from "./conflict/conflictRules.js";
export { driftRules } from "./drift/driftRules.js";
export { crossDocConsistencyRule } from "./drift/crossDocRules.js";
