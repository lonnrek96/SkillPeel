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

const CURSOR_FIELDS = new Set([
  "name",
  "description",
  "globs",
  "alwaysApply"
]);

export const cursorAdapter: PlatformAdapter = {
  id: "cursor",
  displayName: "Cursor",
  knownFrontmatterFields: CURSOR_FIELDS,

  detect(skill: SkillRecord): boolean {
    if (skill.rootRelativePath.includes(".cursor/")) {
      return true;
    }
    return (
      "globs" in skill.frontmatter.fields ||
      "alwaysApply" in skill.frontmatter.fields
    );
  },

  enrich(skill: SkillRecord): AdapterResult {
    const platformFields: PlatformFieldInfo[] = [];
    for (const key of ["globs", "alwaysApply"]) {
      const f = skill.frontmatter.fields[key];
      if (f) {
        platformFields.push({
          field: key,
          platform: "cursor",
          known: true,
          location: f.location
        });
      }
    }

    return {
      platform: "cursor",
      skill: {
        ...skill,
        platform: "cursor",
        scope: skill.rootRelativePath.includes(".cursor")
          ? "cursor"
          : skill.scope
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
      const full = path.join(dirPath, e.name);
      const rel = toRelativePosix(scanRootReal, full);
      if (e.isFile() && e.name === ".cursorrules") {
        notices.push({
          path: rel,
          platform: "cursor",
          format: "cursorrules-legacy",
          reason:
            "Legacy .cursorrules file is a Cursor rule file, not an Agent Skill SKILL.md; excluded from skill count."
        });
      } else if (e.isFile() && e.name.toLowerCase().endsWith(".mdc")) {
        notices.push({
          path: rel,
          platform: "cursor",
          format: "cursor-mdc-rule",
          reason:
            "Cursor .mdc rule format is distinct from standard SKILL.md; listed separately and not double-counted."
        });
      }
    }
    return notices;
  }
};
