import type { SkillRecord } from "../../core/model/types.js";
import type { AdapterResult, PlatformAdapter, PlatformFieldInfo } from "../types.js";

const CLAUDE_CODE_PLATFORM_FIELDS = new Set([
  "allowed-tools",
  "context",
  "agent",
  "model",
  "user-invocable",
  "disable-model-invocation",
  "argument-hint",
  "hooks"
]);

const CLAUDE_ALL_FIELDS = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  ...CLAUDE_CODE_PLATFORM_FIELDS
]);

export const claudeCodeAdapter: PlatformAdapter = {
  id: "claude-code",
  displayName: "Claude Code",
  knownFrontmatterFields: CLAUDE_ALL_FIELDS,

  detect(skill: SkillRecord): boolean {
    if (skill.rootRelativePath.includes(".claude/")) {
      return true;
    }
    return Object.keys(skill.frontmatter.fields).some((k) =>
      CLAUDE_CODE_PLATFORM_FIELDS.has(k)
    );
  },

  enrich(skill: SkillRecord): AdapterResult {
    const platformFields: PlatformFieldInfo[] = [];
    for (const [key, field] of Object.entries(skill.frontmatter.fields)) {
      if (CLAUDE_CODE_PLATFORM_FIELDS.has(key)) {
        platformFields.push({
          field: key,
          platform: "claude-code",
          known: true,
          location: field.location
        });
      }
    }

    return {
      platform: "claude-code",
      skill: {
        ...skill,
        platform: "claude-code",
        scope: skill.rootRelativePath.includes(".claude")
          ? "claude-code"
          : skill.scope
      },
      platformFields,
      extraConfigFiles: [],
      unsupportedNotices: []
    };
  }
};
