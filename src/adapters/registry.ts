import path from "node:path";
import type { PlatformKind, SkillRecord } from "../core/model/types.js";
import { antigravityAdapter } from "./antigravity/antigravityAdapter.js";
import { claudeCodeAdapter } from "./claude-code/claudeCodeAdapter.js";
import { codexAdapter } from "./codex/codexAdapter.js";
import { cursorAdapter } from "./cursor/cursorAdapter.js";
import type {
  AdapterResult,
  PlatformAdapter,
  UnsupportedFormatNotice
} from "./types.js";

const DEFAULT_ADAPTERS: PlatformAdapter[] = [
  claudeCodeAdapter,
  codexAdapter,
  cursorAdapter,
  antigravityAdapter
];

export function getPlatformAdapters(): PlatformAdapter[] {
  return DEFAULT_ADAPTERS.slice();
}

/** A named host collection takes precedence over shared frontmatter such
 * as allowed-tools. Inspect path components only, without reading parents. */
function collectionAdapter(skillDirAbs: string): PlatformAdapter | undefined {
  const parts = path.dirname(skillDirAbs).split(path.sep);
  for (let i = parts.length - 1; i > 0; i--) {
    if (parts[i] !== "skills") continue;
    switch (parts[i - 1]) {
      case ".agents":
      case ".codex": return codexAdapter;
      case ".claude": return claudeCodeAdapter;
      case ".cursor": return cursorAdapter;
      case ".agent":
      case ".antigravity": return antigravityAdapter;
      case "config":
        if (parts[i - 2] === ".gemini") return antigravityAdapter;
    }
  }
  return undefined;
}

export function adaptSkillForPlatform(
  skill: SkillRecord,
  skillDirAbs: string,
  scanRootReal: string,
  adapters: PlatformAdapter[] = DEFAULT_ADAPTERS
): AdapterResult {
  const host = adapters === DEFAULT_ADAPTERS && collectionAdapter(skillDirAbs);
  if (host) return host.enrich(skill, skillDirAbs, scanRootReal);
  for (const adapter of adapters) {
    if (adapter.detect(skill, skillDirAbs)) {
      return adapter.enrich(skill, skillDirAbs, scanRootReal);
    }
  }
  return {
    platform: "agent-skills",
    skill,
    platformFields: [],
    extraConfigFiles: [],
    unsupportedNotices: []
  };
}

export function detectUnsupportedFormatsInDir(
  dirPath: string,
  scanRootReal: string,
  adapters: PlatformAdapter[] = DEFAULT_ADAPTERS
): UnsupportedFormatNotice[] {
  const notices: UnsupportedFormatNotice[] = [];
  for (const adapter of adapters) {
    if (adapter.detectUnsupportedInDir) {
      notices.push(...adapter.detectUnsupportedInDir(dirPath, scanRootReal));
    }
  }
  return notices;
}

export function isKnownPlatformField(
  platform: PlatformKind,
  field: string
): boolean {
  const found = DEFAULT_ADAPTERS.find((a) => a.id === platform);
  if (found) {
    return found.knownFrontmatterFields.has(field);
  }
  return (
    field === "name" ||
    field === "description" ||
    field === "license" ||
    field === "compatibility" ||
    field === "metadata"
  );
}

export {
  codexAdapter,
  claudeCodeAdapter,
  cursorAdapter,
  antigravityAdapter
};
export type {
  PlatformAdapter,
  AdapterResult,
  PlatformFieldInfo,
  UnsupportedFormatNotice
} from "./types.js";
