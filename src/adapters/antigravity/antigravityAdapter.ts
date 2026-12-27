import fs from "node:fs";
import path from "node:path";
import type { SkillRecord } from "../../core/model/types.js";
import { toRelativePosix } from "../../core/utils/paths.js";
import type {
  AdapterResult,
  PlatformAdapter,
  PlatformFieldInfo,
  UnsupportedFormatNotice
} from "../types.js";

const ANTIGRAVITY_FIELDS = new Set([
  "name",
  "description",
  "license",
  "metadata",
  "allowed-tools"
]);

export const antigravityAdapter: PlatformAdapter = {
  id: "antigravity",
  displayName: "Google Antigravity",
  knownFrontmatterFields: ANTIGRAVITY_FIELDS,

  detect(skill: SkillRecord): boolean {
    return (
      skill.rootRelativePath.includes(".agent/skills") ||
      skill.rootRelativePath.includes(".gemini/config/skills") ||
      skill.rootRelativePath.includes(".antigravity/")
    );
  },

  enrich(skill: SkillRecord): AdapterResult {
    const platformFields: PlatformFieldInfo[] = [];
    for (const [key, field] of Object.entries(skill.frontmatter.fields)) {
      if (key === "metadata" || key === "allowed-tools" || key === "license") {
        platformFields.push({
          field: key,
          platform: "antigravity",
          known: true,
          location: field.location
        });
      }
    }

    return {
      platform: "antigravity",
      skill: {
        ...skill,
        platform: "antigravity",
        scope: "antigravity"
      },
      platformFields,
      extraConfigFiles: [],
      unsupportedNotices: []
    };
  },

  detectUnsupportedInDir(
    dirPath: string,
    scanRootReal: string
  ): UnsupportedFormatNotice[] {
    const notices: UnsupportedFormatNotice[] = [];
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return notices;
    }
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith(".workflow.md")) {
        notices.push({
          path: toRelativePosix(scanRootReal, path.join(dirPath, e.name)),
          platform: "antigravity",
          format: "antigravity-legacy-workflow",
          reason:
            "Legacy Antigravity workflow file is not a standard SKILL.md entry; unsupported for skill lint."
        });
      }
    }
    return notices;
  }
};
