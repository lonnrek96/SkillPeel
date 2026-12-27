import type { ExtractedReference, MarkdownRefKind } from "../model/types.js";

const EXTERNAL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const WINDOWS_ABS_RE = /^[a-zA-Z]:[\\/]/;
const DYNAMIC_PATTERN_RE = /(\{[^}]+\}|\$\{[^}]+\}|<[^>]+>|\*|\?)/;
const GLOB_CLASS_RE = /\[[^\]]+\]/;
const QUERY_PAIR_RE = /^[A-Za-z0-9._~-]+=(?:[\p{L}\p{M}\p{N}._~+/-]|%[0-9a-fA-F]{2})*$/u;

export function classifyTarget(rawTarget: string): {
  cleanedTarget: string;
  isExternal: boolean;
  isFragmentOnly: boolean;
  isDynamic: boolean;
  isAbsolutePath: boolean;
} {
  let target = rawTarget.trim();
  if (target.startsWith("<") && target.endsWith(">")) {
    target = target.slice(1, -1).trim();
  }

  if (target.startsWith("#")) {
    return {
      cleanedTarget: "",
      isExternal: false,
      isFragmentOnly: true,
      isDynamic: false,
      isAbsolutePath: false
    };
  }

  if (
    target.startsWith("//") ||
    (EXTERNAL_SCHEME_RE.test(target) && !WINDOWS_ABS_RE.test(target))
  ) {
    return {
      cleanedTarget: target,
      isExternal: true,
      isFragmentOnly: false,
      isDynamic: false,
      isAbsolutePath: false
    };
  }

  const hashIdx = target.indexOf("#");
  const withoutFrag = hashIdx >= 0 ? target.slice(0, hashIdx) : target;
  const queryIdx = withoutFrag.indexOf("?");
  const pathBeforeQuery = queryIdx >= 0 ? withoutFrag.slice(0, queryIdx) : withoutFrag;

  // Only treat a question mark as a query delimiter for explicit key=value pairs.
  const hasLiteralQuery = queryIdx > 0 && !GLOB_CLASS_RE.test(pathBeforeQuery) &&
    withoutFrag.slice(queryIdx + 1).split("&").every(pair => QUERY_PAIR_RE.test(pair));
  const pathForResolution = hasLiteralQuery ? pathBeforeQuery : withoutFrag;
  const isDynamic = DYNAMIC_PATTERN_RE.test(pathForResolution);
  const cleanedTarget = (isDynamic ? withoutFrag : pathForResolution).trim();
  const isAbsolutePath =
    cleanedTarget.startsWith("/") || WINDOWS_ABS_RE.test(cleanedTarget);

  return {
    cleanedTarget,
    isExternal: false,
    isFragmentOnly: cleanedTarget === "",
    isDynamic,
    isAbsolutePath
  };
}

/**
 * Strip inline backtick code spans from a single line by replacing them with spaces
 * of identical length so character column offsets remain exact.
 */
function maskInlineCode(line: string): string {
  // The parser and source locations index strings by UTF-16 code units.
  const chars = line.split("");
  const out = [...chars];
  let i = 0;
  while (i < chars.length) {
    if (chars[i] !== "`") {
      i += 1;
      continue;
    }
    let ticks = 0;
    while (i + ticks < chars.length && chars[i + ticks] === "`") {
      ticks += 1;
    }
    let close = i + ticks;
    let found = -1;
    while (close < chars.length) {
      if (chars[close] === "`") {
        let closeTicks = 0;
        while (
          close + closeTicks < chars.length &&
          chars[close + closeTicks] === "`"
        ) {
          closeTicks += 1;
        }
        if (closeTicks === ticks) {
          found = close + closeTicks;
          break;
        }
        close += closeTicks;
      } else {
        close += 1;
      }
    }
    if (found !== -1) {
      for (let k = i; k < found; k += 1) {
        out[k] = " ";
      }
      i = found;
    } else {
      i += ticks;
    }
  }
  return out.join("");
}

/**
 * Parse the destination inside `(...)` starting right after `(`.
 * Handles optional angle brackets, balanced parentheses, and optional titles.
 */
function parseLinkDestination(
  maskedLine: string,
  rawLine: string,
  openParenIndex: number
): { rawTarget: string; targetStart: number; endIndex: number } | null {
  let i = openParenIndex + 1;
  const len = maskedLine.length;

  while (i < len && (maskedLine[i] === " " || maskedLine[i] === "\t")) {
    i += 1;
  }
  if (i >= len || maskedLine[i] === ")") {
    return null;
  }

  const targetStart = i;
  if (maskedLine[i] === "<") {
    const closeAngle = maskedLine.indexOf(">", i + 1);
    if (closeAngle === -1) {
      return null;
    }
    const closeParen = maskedLine.indexOf(")", closeAngle + 1);
    if (closeParen === -1) {
      return null;
    }
    return {
      rawTarget: rawLine.slice(targetStart, closeAngle + 1),
      targetStart,
      endIndex: closeParen
    };
  }

  let depth = 0;
  let targetEnd = i;
  let inTitle = false;
  let j = i;
  for (; j < len; j += 1) {
    const ch = maskedLine[j];
    if (ch === "\\" && j + 1 < len) {
      j += 1;
      if (!inTitle) {
        targetEnd = j + 1;
      }
      continue;
    }
    if (!inTitle) {
      if (ch === "(") {
        depth += 1;
        targetEnd = j + 1;
      } else if (ch === ")") {
        if (depth === 0) {
          return {
            rawTarget: rawLine.slice(targetStart, targetEnd),
            targetStart,
            endIndex: j
          };
        }
        depth -= 1;
        targetEnd = j + 1;
      } else if (ch === " " || ch === "\t") {
        inTitle = true;
      } else {
        targetEnd = j + 1;
      }
    } else if (ch === ")") {
      return {
        rawTarget: rawLine.slice(targetStart, targetEnd),
        targetStart,
        endIndex: j
      };
    }
  }
  return null;
}

/**
 * Extract Markdown file references from lines, preserving exact 1-based line and column numbers.
 * Skips fenced code blocks (``` / ~~~) and inline code spans.
 */
export function extractMarkdownReferences(
  sourceFile: string,
  lines: string[],
  startLineNumber = 1
): ExtractedReference[] {
  const refs: ExtractedReference[] = [];
  let activeFence: { char: string; length: number } | null = null;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx] ?? "";
    const lineNumber = startLineNumber + idx;

    // Track CommonMark fenced code blocks
    const fenceMatch = rawLine.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? "";
      const markerChar = marker[0] ?? "`";
      if (!activeFence) {
        activeFence = { char: markerChar, length: marker.length };
        continue;
      }
      if (
        activeFence.char === markerChar &&
        marker.length >= activeFence.length &&
        rawLine.trim().slice(marker.length).trim() === ""
      ) {
        activeFence = null;
        continue;
      }
    }
    if (activeFence) {
      continue;
    }

    // Reference-style link definition: [id]: target "optional title"
    const defMatch = rawLine.match(
      /^\s{0,3}\[([^\]]+)\]:\s*(<[^>]+>|[^\s]+)(?:\s|$)/
    );
    if (defMatch && defMatch[2]) {
      const rawTarget = defMatch[2];
      const col = rawLine.indexOf(rawTarget) + 1;
      const classified = classifyTarget(rawTarget);
      refs.push({
        sourceFile,
        kind: "definition",
        rawTarget,
        cleanedTarget: classified.cleanedTarget,
        location: {
          file: sourceFile,
          line: lineNumber,
          column: col,
          endLine: lineNumber,
          endColumn: col + rawTarget.length,
          snippet: rawLine.trim()
        },
        isExternal: classified.isExternal,
        isFragmentOnly: classified.isFragmentOnly,
        isDynamic: classified.isDynamic,
        isAbsolutePath: classified.isAbsolutePath
      });
      continue;
    }

    const masked = maskInlineCode(rawLine);

    // Inline links & images: [text](target) / ![alt](target)
    let cursor = 0;
    while (cursor < masked.length) {
      const openBracket = masked.indexOf("[", cursor);
      if (openBracket === -1) {
        break;
      }
      // Find matching closing bracket on the same line
      let depth = 0;
      let closeBracket = -1;
      for (let i = openBracket; i < masked.length; i += 1) {
        const ch = masked[i];
        if (ch === "\\" && i + 1 < masked.length) {
          i += 1;
          continue;
        }
        if (ch === "[") {
          depth += 1;
        } else if (ch === "]") {
          depth -= 1;
          if (depth === 0) {
            closeBracket = i;
            break;
          }
        }
      }
      if (closeBracket === -1) {
        cursor = openBracket + 1;
        continue;
      }

      if (masked[closeBracket + 1] === "(") {
        const dest = parseLinkDestination(masked, rawLine, closeBracket + 1);
        if (dest) {
          const isImage = openBracket > 0 && masked[openBracket - 1] === "!";
          const kind: MarkdownRefKind = isImage ? "image" : "link";
          const classified = classifyTarget(dest.rawTarget);
          refs.push({
            sourceFile,
            kind,
            rawTarget: dest.rawTarget,
            cleanedTarget: classified.cleanedTarget,
            location: {
              file: sourceFile,
              line: lineNumber,
              column: dest.targetStart + 1,
              endLine: lineNumber,
              endColumn: dest.targetStart + dest.rawTarget.length + 1,
              snippet: rawLine.trim()
            },
            isExternal: classified.isExternal,
            isFragmentOnly: classified.isFragmentOnly,
            isDynamic: classified.isDynamic,
            isAbsolutePath: classified.isAbsolutePath
          });
          cursor = dest.endIndex + 1;
          continue;
        }
      }

      cursor = closeBracket + 1;
    }
  }

  return refs;
}
