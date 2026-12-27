import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import type { SkillRecord } from "../../core/model/types.js";
import { toRelativePosix } from "../../core/utils/paths.js";
import type { AdapterResult, PlatformAdapter, PlatformFieldInfo } from "../types.js";

const CODEX_FIELDS = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools"
]);

export const codexAdapter: PlatformAdapter = {
  id: "codex",
  displayName: "OpenAI Codex",
  knownFrontmatterFields: CODEX_FIELDS,

  detect(skill: SkillRecord, skillDirAbs: string): boolean {
    if (
      skill.rootRelativePath.includes(".codex/skills") ||
      skill.rootRelativePath.includes(".agents/skills")
    ) {
      return true;
    }
    return fs.existsSync(path.join(skillDirAbs, "agents", "openai.yaml"));
  },

  enrich(skill: SkillRecord, skillDirAbs: string, scanRootReal: string): AdapterResult {
    const platformFields: PlatformFieldInfo[] = [];
    for (const [key, field] of Object.entries(skill.frontmatter.fields)) {
      if (CODEX_FIELDS.has(key) && key !== "name" && key !== "description") {
        platformFields.push({
          field: key,
          platform: "codex",
          known: true,
          location: field.location
        });
      }
    }

    const extraConfigFiles: AdapterResult["extraConfigFiles"] = [];
    const openaiYamlPath = path.join(skillDirAbs, "agents", "openai.yaml");
    if (fs.existsSync(openaiYamlPath)) {
      const rel = toRelativePosix(scanRootReal, openaiYamlPath);
      try {
        const raw = fs.readFileSync(openaiYamlPath, "utf8");
        const parsed = parse(raw) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          extraConfigFiles.push({
            file: rel,
            parsed: true,
            data: parsed as Record<string, unknown>
          });
        } else {
          extraConfigFiles.push({
            file: rel,
            parsed: false,
            error: "agents/openai.yaml must be a YAML mapping."
          });
        }
      } catch (err) {
        extraConfigFiles.push({
          file: rel,
          parsed: false,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }

    return {
      platform: "codex",
      skill: {
        ...skill,
        platform: "codex",
        scope: skill.rootRelativePath.includes(".codex") ? "codex" : skill.scope
      },
      platformFields,
      extraConfigFiles,
      unsupportedNotices: []
    };
  }
};
