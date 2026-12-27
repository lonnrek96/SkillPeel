import type { SkillResource } from "../model/types.js";
import { toRelativePosix } from "../utils/paths.js";

/** Only record directories already visited by discovery, never probe link targets. */
export function directoryResource(
  scanRoot: string,
  skillRoot: string,
  absolutePath: string
): SkillResource {
  return {
    relativePath: toRelativePosix(scanRoot, absolutePath),
    skillRelativePath: toRelativePosix(skillRoot, absolutePath),
    absolutePath,
    sizeBytes: 0,
    readable: true,
    isMarkdown: false
  };
}
