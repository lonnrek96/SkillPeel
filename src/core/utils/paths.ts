import path from "node:path";
import type { LineEndingStyle } from "../model/types.js";

/**
 * Locale-independent codepoint comparison so outputs are identical across OSes.
 */
export function compareCodepoint(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Convert OS path separators to POSIX forward slashes.
 */
export function toPosixPath(input: string): string {
  return input.split(path.sep).join("/");
}

/**
 * Return POSIX relative path from root to target ("." when equal).
 */
export function toRelativePosix(root: string, target: string): string {
  const rel = path.relative(root, target);
  if (!rel || rel === "") {
    return ".";
  }
  return toPosixPath(rel);
}

/**
 * Check whether `candidateRealPath` is identical to or inside `rootRealPath`.
 */
export function isWithinRoot(
  rootRealPath: string,
  candidateRealPath: string
): boolean {
  const rel = path.relative(rootRealPath, candidateRealPath);
  if (rel === "") {
    return true;
  }
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Create a privacy-safe display label for the target path (never leaks absolute home paths).
 */
export function sanitizeTargetLabel(rawTarget: string): string {
  if (!path.isAbsolute(rawTarget)) {
    const normalized = toPosixPath(path.normalize(rawTarget));
    return normalized === "" ? "." : normalized;
  }
  const base = path.basename(rawTarget);
  return base || ".";
}

export interface SplitLinesResult {
  lines: string[];
  lineEnding: LineEndingStyle;
  hadBom: boolean;
}

/**
 * Split text into 1-based indexable lines while accurately classifying CRLF/LF/mixed endings.
 * Handles UTF-8 BOM without shifting line numbers.
 */
export function splitLinesPreserveInfo(raw: string): SplitLinesResult {
  let content = raw;
  let hadBom = false;
  if (content.startsWith("\uFEFF")) {
    hadBom = true;
    content = content.slice(1);
  }

  let hasCrlf = false;
  let hasLf = false;

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (ch === "\r") {
      if (content[i + 1] === "\n") {
        hasCrlf = true;
        i += 1;
      } else {
        hasLf = true;
      }
    } else if (ch === "\n") {
      hasLf = true;
    }
  }

  let lineEnding: LineEndingStyle = "none";
  if (hasCrlf && hasLf) {
    lineEnding = "mixed";
  } else if (hasCrlf) {
    lineEnding = "crlf";
  } else if (hasLf) {
    lineEnding = "lf";
  }

  const normalized = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  // Drop trailing empty element caused by a final newline so line count matches editors
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  return { lines, lineEnding, hadBom };
}
