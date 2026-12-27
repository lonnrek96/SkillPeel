import type { PlatformKind, SkillRecord, SourceLocation } from "../core/model/types.js";

export interface PlatformFieldInfo {
  field: string;
  platform: PlatformKind;
  known: boolean;
  location?: SourceLocation;
}

export interface UnsupportedFormatNotice {
  path: string;
  platform: PlatformKind;
  format: string;
  reason: string;
}

export interface AdapterResult {
  platform: PlatformKind;
  skill: SkillRecord;
  platformFields: PlatformFieldInfo[];
  extraConfigFiles: Array<{ file: string; parsed: boolean; data?: Record<string, unknown>; error?: string }>;
  unsupportedNotices: UnsupportedFormatNotice[];
}

export interface PlatformAdapter {
  readonly id: PlatformKind;
  readonly displayName: string;
  readonly knownFrontmatterFields: ReadonlySet<string>;
  detect(skill: SkillRecord, skillDirAbs: string): boolean;
  enrich(skill: SkillRecord, skillDirAbs: string, scanRootReal: string): AdapterResult;
  detectUnsupportedInDir?(dirPath: string, scanRootReal: string): UnsupportedFormatNotice[];
}
