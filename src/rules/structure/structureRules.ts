import path from "node:path";
import type { SkillRuleDefinition } from "../../core/engine/ruleEngine.js";
import type { Finding, SkillRecord, FrontmatterField } from "../../core/model/types.js";

const VALID_SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RELEASE_DIRECTORY_RE = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/;
const MAX_SKILL_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;
const MIN_ADVISORY_DESCRIPTION_LENGTH = 12;

function pluginCaseAdvisory(
  skill: SkillRecord, field: FrontmatterField, ruleId: "STRUCT003" | "STRUCT005"
): Finding | undefined {
  const name = field.value;
  if (!skill.plugin || typeof name !== "string" || !/^[A-Za-z0-9-]+$/.test(name) ||
      name === skill.dirName || name.toLowerCase() !== skill.dirName ||
      name.length > MAX_SKILL_NAME_LENGTH || !VALID_SKILL_NAME_RE.test(skill.dirName)) return;
  return {
    ruleId, category: "structure", standard: "platform-advisory", severity: "P2",
    confidence: "confirmed", status: "warning", skillId: skill.id,
    message: ruleId === "STRUCT003"
      ? `Plugin '${skill.plugin.name}' declares '${name}' with uppercase letters. Standalone skill names require lowercase.`
      : `Plugin skill name '${name}' differs from directory '${skill.dirName}' only in case.`,
    location: field.location,
    evidence: [{ location: field.location, label: `declared '${name}' vs directory '${skill.dirName}'` }],
    suggestion: `For standalone distribution, use 'name: ${skill.dirName}' in the source package.`,
    meta: { reason: "plugin-name-case", plugin: skill.plugin.name, declaredName: name, directoryName: skill.dirName }
  };
}

export const structMissingEntryRule: SkillRuleDefinition = {
  id: "STRUCT001",
  category: "structure",
  standard: "agent-skills",
  scope: "skill",
  defaultSeverity: "P1",
  summary: "Skill directory is missing required SKILL.md entry file.",
  run({ skill }) {
    if (skill.parseStatus !== "missing-entry") {
      return [];
    }
    const location = {
      file:
        skill.rootRelativePath === "."
          ? "SKILL.md"
          : `${skill.rootRelativePath}/SKILL.md`,
      line: 1,
      column: 1
    };
    return [
      {
        ruleId: "STRUCT001",
        category: "structure",
        standard: "agent-skills",
        severity: "P1",
        confidence: "confirmed",
        status: "error",
        skillId: skill.id,
        message: `Missing required entry file SKILL.md in '${skill.id}'.`,
        location,
        evidence: [{ location, label: "expected entry file" }],
        suggestion: "Add a SKILL.md file with valid YAML frontmatter."
      }
    ];
  }
};

export const structFrontmatterRule: SkillRuleDefinition = {
  id: "STRUCT002",
  category: "structure",
  standard: "agent-skills",
  scope: "skill",
  defaultSeverity: "P1",
  summary: "SKILL.md frontmatter is missing, unclosed, or contains invalid YAML.",
  run({ skill }) {
    if (
      skill.parseStatus === "missing-entry" ||
      skill.parseStatus === "unreadable"
    ) {
      return [];
    }
    const fm = skill.frontmatter;
    if (fm.status === "ok" || fm.status === "empty" || fm.status === "not-applicable") {
      return [];
    }

    const findings: Finding[] = [];
    for (const issue of fm.errors) {
      const loc = issue.location ?? {
        file: skill.entryFile ?? "SKILL.md",
        line: 1,
        column: 1
      };
      findings.push({
        ruleId: "STRUCT002",
        category: "structure",
        standard: "agent-skills",
        severity: "P1",
        confidence: "confirmed",
        status: "error",
        skillId: skill.id,
        message: `Invalid frontmatter: ${issue.message}`,
        location: loc,
        evidence: [{ location: loc, label: issue.code }],
        suggestion:
          "Fix YAML frontmatter syntax between opening and closing '---' delimiters.",
        meta: { issueCode: issue.code }
      });
    }
    return findings;
  }
};

export const structNameFieldRule: SkillRuleDefinition = {
  id: "STRUCT003",
  category: "structure",
  standard: "agent-skills",
  scope: "skill",
  defaultSeverity: "P1",
  summary: "Required frontmatter 'name' field is missing or invalid.",
  run({ skill }) {
    const fm = skill.frontmatter;
    // Do not guess missing fields when YAML failed to parse
    if (fm.status !== "ok" && fm.status !== "empty") {
      return [];
    }

    const field = fm.fields["name"];
    if (!field || field.value === undefined || field.value === null) {
      const loc = {
        file: skill.entryFile ?? "SKILL.md",
        line: fm.startLine ?? 1,
        column: 1,
        snippet: "---"
      };
      return [
        {
          ruleId: "STRUCT003",
          category: "structure",
          standard: "agent-skills",
          severity: "P1",
          confidence: "confirmed",
          status: "error",
          skillId: skill.id,
          message: "Frontmatter is missing required 'name' field.",
          location: loc,
          evidence: [{ location: loc, label: "frontmatter start" }],
          suggestion: `Add 'name: ${skill.dirName}' to YAML frontmatter.`
        }
      ];
    }

    if (typeof field.value !== "string" || field.value.trim() === "") {
      return [
        {
          ruleId: "STRUCT003",
          category: "structure",
          standard: "agent-skills",
          severity: "P1",
          confidence: "confirmed",
          status: "error",
          skillId: skill.id,
          message: "Frontmatter 'name' must be a non-empty string.",
          location: field.location,
          evidence: [{ location: field.location, label: "name field" }],
          suggestion: `Set 'name' to a lowercase slug matching '${skill.dirName}'.`
        }
      ];
    }

    const name = field.value;
    if (
      name.length > MAX_SKILL_NAME_LENGTH ||
      !VALID_SKILL_NAME_RE.test(name)
    ) {
      const advisory = pluginCaseAdvisory(skill, field, "STRUCT003");
      if (advisory) return [advisory];
      return [
        {
          ruleId: "STRUCT003",
          category: "structure",
          standard: "agent-skills",
          severity: "P1",
          confidence: "confirmed",
          status: "error",
          skillId: skill.id,
          message: `Frontmatter 'name' ('${name}') must be 1-${MAX_SKILL_NAME_LENGTH} chars of lowercase letters, digits, and single hyphens.`,
          location: field.location,
          evidence: [{ location: field.location, label: "invalid name format" }],
          suggestion:
            "Use lowercase alphanumeric characters separated by single hyphens (e.g. 'my-skill')."
        }
      ];
    }

    return [];
  }
};

export const structDescriptionFieldRule: SkillRuleDefinition = {
  id: "STRUCT004",
  category: "structure",
  standard: "agent-skills",
  scope: "skill",
  defaultSeverity: "P1",
  summary: "Required frontmatter 'description' field is missing or invalid.",
  run({ skill }) {
    const fm = skill.frontmatter;
    if (fm.status !== "ok" && fm.status !== "empty") {
      return [];
    }

    const field = fm.fields["description"];
    if (!field || field.value === undefined || field.value === null) {
      const loc = {
        file: skill.entryFile ?? "SKILL.md",
        line: fm.startLine ?? 1,
        column: 1,
        snippet: "---"
      };
      return [
        {
          ruleId: "STRUCT004",
          category: "structure",
          standard: "agent-skills",
          severity: "P1",
          confidence: "confirmed",
          status: "error",
          skillId: skill.id,
          message: "Frontmatter is missing required 'description' field.",
          location: loc,
          evidence: [{ location: loc, label: "frontmatter start" }],
          suggestion:
            "Add a concise 'description' explaining what the skill does and when to use it."
        }
      ];
    }

    if (typeof field.value !== "string" || field.value.trim() === "") {
      return [
        {
          ruleId: "STRUCT004",
          category: "structure",
          standard: "agent-skills",
          severity: "P1",
          confidence: "confirmed",
          status: "error",
          skillId: skill.id,
          message: "Frontmatter 'description' must be a non-empty string.",
          location: field.location,
          evidence: [{ location: field.location, label: "description field" }],
          suggestion: "Provide a non-empty string description."
        }
      ];
    }

    if (field.value.length > MAX_DESCRIPTION_LENGTH) {
      return [
        {
          ruleId: "STRUCT004",
          category: "structure",
          standard: "agent-skills",
          severity: "P1",
          confidence: "confirmed",
          status: "error",
          skillId: skill.id,
          message: `Frontmatter 'description' exceeds ${MAX_DESCRIPTION_LENGTH} characters (${field.value.length}).`,
          location: field.location,
          evidence: [{ location: field.location, label: "description length" }],
          suggestion: `Shorten description to at most ${MAX_DESCRIPTION_LENGTH} characters.`
        }
      ];
    }

    return [];
  }
};

export const structNameDirectoryMatchRule: SkillRuleDefinition = {
  id: "STRUCT005",
  category: "structure",
  standard: "agent-skills",
  scope: "skill",
  defaultSeverity: "P1",
  summary: "Frontmatter 'name' must match the skill or versioned package directory name.",
  run({ skill, discovery }) {
    const fm = skill.frontmatter;
    if (fm.status !== "ok") {
      return [];
    }

    const field = fm.fields["name"];
    if (!field || typeof field.value !== "string" || field.value.trim() === "") {
      return [];
    }

    // A packaged source may be stored as <slug>/<major.minor.patch>/SKILL.md.
    // Match the exact slug using path components only. Never read the parent.
    const isRelease = RELEASE_DIRECTORY_RE.test(skill.dirName);
    if (isRelease && discovery.rootRealPath && VALID_SKILL_NAME_RE.test(field.value)
      && field.value.length <= MAX_SKILL_NAME_LENGTH) {
      const dir = path.join(discovery.rootRealPath, skill.rootRelativePath);
      if (path.basename(dir) === skill.dirName && path.basename(path.dirname(dir)) === field.value) {
        return [];
      }
    }
    if (field.value !== skill.dirName) {
      const advisory = pluginCaseAdvisory(skill, field, "STRUCT005");
      if (advisory) return [advisory];
      const install = skill.installTarget;
      if (install && install.name === field.value) {
        return [{
          ruleId: "STRUCT005", category: "structure", standard: "platform-advisory",
          severity: "P2", confidence: "likely", status: "warning", skillId: skill.id,
          message: `Source folder '${skill.dirName}' differs from '${install.name}', the installer's declared destination.`,
          location: field.location,
          evidence: [
            { location: field.location, label: "declared name" },
            { location: install.location, label: "matching staged and destination names" }
          ],
          suggestion: "Verify the packaged directory before distributing this skill independently.",
          meta: { reason: "source-install-name", declaredName: field.value, directoryName: skill.dirName }
        }];
      }
      return [
        {
          ruleId: "STRUCT005",
          category: "structure",
          standard: "agent-skills",
          severity: "P1",
          confidence: "confirmed",
          status: "error",
          skillId: skill.id,
          message: `Frontmatter name '${field.value}' does not match parent directory '${skill.dirName}'.`,
          location: field.location,
          evidence: [
            {
              location: field.location,
              label: `declared '${field.value}' vs directory '${skill.dirName}'`
            }
          ],
          suggestion: isRelease
            ? "Match 'name' to the package slug above the version, or install under a matching slug."
            : `Rename the directory to '${field.value}' or update 'name' to '${skill.dirName}'.`,
          meta: {
            declaredName: field.value,
            directoryName: skill.dirName
          }
        }
      ];
    }

    return [];
  }
};

export const structDescriptionAdvisoryRule: SkillRuleDefinition = {
  id: "STRUCT006",
  category: "structure",
  standard: "platform-advisory",
  scope: "skill",
  defaultSeverity: "P3",
  summary:
    "Platform advisory: very brief description may lack clear trigger guidance.",
  run({ skill, config }) {
    const fm = skill.frontmatter;
    if (fm.status !== "ok") {
      return [];
    }
    const field = fm.fields["description"];
    if (!field || typeof field.value !== "string") {
      return [];
    }
    const minLen =
      typeof config.options["minLength"] === "number"
        ? config.options["minLength"]
        : MIN_ADVISORY_DESCRIPTION_LENGTH;

    const trimmed = field.value.trim();
    if (trimmed.length > 0 && trimmed.length < minLen) {
      return [
        {
          ruleId: "STRUCT006",
          category: "structure",
          standard: "platform-advisory",
          severity: "P3",
          confidence: "needs-review",
          status: "needs-review",
          skillId: skill.id,
          message: `Description is very brief (${trimmed.length} chars); consider clarifying when to trigger this skill.`,
          location: field.location,
          evidence: [{ location: field.location, label: "platform advisory" }],
          suggestion:
            "Add trigger conditions or usage context to help agents decide when to activate this skill."
        }
      ];
    }
    return [];
  }
};

export const structureRules: SkillRuleDefinition[] = [
  structMissingEntryRule,
  structFrontmatterRule,
  structNameFieldRule,
  structDescriptionFieldRule,
  structNameDirectoryMatchRule,
  structDescriptionAdvisoryRule
];
