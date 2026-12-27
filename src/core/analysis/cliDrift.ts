import fs from "node:fs";
import type {
  SkillRecord,
  SkillResource,
  SourceLocation
} from "../model/types.js";
import { splitLinesPreserveInfo } from "../utils/paths.js";
import { findScriptFlagUsages } from "./cliInvocations.js";

export interface DeclaredCliOption {
  flag: string;
  aliases: string[];
  location: SourceLocation;
}

export interface RenameHint {
  oldFlag: string;
  newFlag: string;
  location: SourceLocation;
}

export interface ParsedCliSpec {
  file: string;
  language:
    | "python-argparse"
    | "python-click"
    | "node-parseargs"
    | "node-commander"
    | "node-yargs";
  declaredOptions: Map<string, DeclaredCliOption>;
  parseCallLocations: SourceLocation[];
  isDynamicDelegation: boolean;
  delegationEvidence: SourceLocation[];
  renameHints: RenameHint[];
}

export interface DocFlagUsage {
  flag: string;
  location: SourceLocation;
}

export interface CliDriftAnalysis {
  specs: ParsedCliSpec[];
  usages: DocFlagUsage[];
  confirmedUnknown: Array<{
    usage: DocFlagUsage;
    spec: ParsedCliSpec;
    renameHint?: RenameHint;
  }>;
  unverifiableDynamic: Array<{
    usage: DocFlagUsage;
    spec: ParsedCliSpec;
  }>;
}

const STRING_LITERAL_RE = /(['"])(-{1,2}[A-Za-z0-9][A-Za-z0-9_-]*)\1/g;
const RENAME_COMMENT_RE =
  /(?:renamed|replaced|deprecated)\s+(--?[A-Za-z0-9][A-Za-z0-9_-]*)\s+(?:to|with|by|->)\s+(--?[A-Za-z0-9][A-Za-z0-9_-]*)/i;
const DOC_FLAG_RE = /(?:^|[\s(`"'[,])(--[A-Za-z][A-Za-z0-9_-]*|-[A-Za-z])(?=$|[\s)`"',=.:;\]])/g;
const OPTION_INSTRUCTION = /^\s*(?:run\s+with\s+|(?:使用|[\p{Script=Han}]*請用)\s*)-/iu;

/**
 * Statically parse Python argparse CLI option declarations without executing any code.
 */
export function parsePythonArgparse(
  relativePath: string,
  content: string
): ParsedCliSpec | null {
  if (!/argparse|ArgumentParser|add_argument/.test(content)) {
    return null;
  }

  const { lines } = splitLinesPreserveInfo(content);
  const declaredOptions = new Map<string, DeclaredCliOption>();
  const parseCallLocations: SourceLocation[] = [];
  const delegationEvidence: SourceLocation[] = [];
  const renameHints: RenameHint[] = [];
  let isDynamicDelegation = false;

  // Always include built-in argparse help flags
  const helpLoc: SourceLocation = { file: relativePath, line: 1, column: 1 };
  declaredOptions.set("-h", { flag: "-h", aliases: ["-h", "--help"], location: helpLoc });
  declaredOptions.set("--help", { flag: "--help", aliases: ["-h", "--help"], location: helpLoc });

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;

    const renameMatch = line.match(RENAME_COMMENT_RE);
    if (renameMatch && renameMatch[1] && renameMatch[2]) {
      renameHints.push({
        oldFlag: renameMatch[1],
        newFlag: renameMatch[2],
        location: {
          file: relativePath,
          line: lineNo,
          column: (renameMatch.index ?? 0) + 1,
          snippet: line.trim()
        }
      });
    }

    // Detect add_argument(...) declarations (handles single-line and multi-line calls)
    if (/\.add_argument\s*\(/.test(line)) {
      let callBlock = line;
      let depth =
        (line.match(/\(/g)?.length ?? 0) - (line.match(/\)/g)?.length ?? 0);
      let j = i + 1;
      while (depth > 0 && j < lines.length && j < i + 15) {
        const nextLine = lines[j] ?? "";
        callBlock += "\n" + nextLine;
        depth +=
          (nextLine.match(/\(/g)?.length ?? 0) -
          (nextLine.match(/\)/g)?.length ?? 0);
        j += 1;
      }

      const flags: string[] = [];
      let m: RegExpExecArray | null;
      STRING_LITERAL_RE.lastIndex = 0;
      while ((m = STRING_LITERAL_RE.exec(callBlock)) !== null) {
        if (m[2]) {
          flags.push(m[2]);
        }
      }
      if (flags.length > 0) {
        const loc: SourceLocation = {
          file: relativePath,
          line: lineNo,
          column: line.indexOf("add_argument") + 1,
          snippet: line.trim()
        };
        for (const f of flags) {
          declaredOptions.set(f, {
            flag: f,
            aliases: flags,
            location: loc
          });
        }
      }
    }

    // Detect dynamic delegation (parse_known_args, REMAINDER, dispatch/forward)
    if (
      /\.parse_known_args\s*\(/.test(line) ||
      /argparse\.REMAINDER/.test(line)
    ) {
      isDynamicDelegation = true;
      delegationEvidence.push({
        file: relativePath,
        line: lineNo,
        column: 1,
        snippet: line.trim()
      });
    } else if (/dispatch\s*\(|subprocess\.|execv|passthrough/i.test(line) && isDynamicDelegation) {
      delegationEvidence.push({
        file: relativePath,
        line: lineNo,
        column: 1,
        snippet: line.trim()
      });
    }

    if (/\.parse_args\s*\(/.test(line)) {
      parseCallLocations.push({
        file: relativePath,
        line: lineNo,
        column: line.indexOf("parse_args") + 1,
        snippet: line.trim()
      });
    }
  }

  return {
    file: relativePath,
    language: "python-argparse",
    declaredOptions,
    parseCallLocations,
    isDynamicDelegation,
    delegationEvidence,
    renameHints
  };
}

/**
 * Statically parse Python click (@click.option) declarations without executing any code.
 */
export function parsePythonClick(
  relativePath: string,
  content: string
): ParsedCliSpec | null {
  if (!/@click\.option|@click\.command/.test(content)) {
    return null;
  }
  const { lines } = splitLinesPreserveInfo(content);
  const declaredOptions = new Map<string, DeclaredCliOption>();
  const parseCallLocations: SourceLocation[] = [];
  const delegationEvidence: SourceLocation[] = [];
  const renameHints: RenameHint[] = [];
  let isDynamicDelegation = false;

  const helpLoc: SourceLocation = { file: relativePath, line: 1, column: 1 };
  declaredOptions.set("-h", { flag: "-h", aliases: ["-h", "--help"], location: helpLoc });
  declaredOptions.set("--help", { flag: "--help", aliases: ["-h", "--help"], location: helpLoc });

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;

    const renameMatch = line.match(RENAME_COMMENT_RE);
    if (renameMatch && renameMatch[1] && renameMatch[2]) {
      renameHints.push({
        oldFlag: renameMatch[1],
        newFlag: renameMatch[2],
        location: { file: relativePath, line: lineNo, column: 1, snippet: line.trim() }
      });
    }

    if (/@click\.command/.test(line)) {
      parseCallLocations.push({
        file: relativePath,
        line: lineNo,
        column: 1,
        snippet: line.trim()
      });
    }
    if (/ignore_unknown_options\s*=\s*True|allow_extra_args\s*=\s*True/.test(line)) {
      isDynamicDelegation = true;
      delegationEvidence.push({
        file: relativePath,
        line: lineNo,
        column: 1,
        snippet: line.trim()
      });
    }
    if (/@click\.option\s*\(/.test(line)) {
      const flags: string[] = [];
      let m: RegExpExecArray | null;
      STRING_LITERAL_RE.lastIndex = 0;
      while ((m = STRING_LITERAL_RE.exec(line)) !== null) {
        if (m[2]) flags.push(m[2]);
      }
      if (flags.length > 0) {
        const loc: SourceLocation = {
          file: relativePath,
          line: lineNo,
          column: line.indexOf("@click.option") + 1,
          snippet: line.trim()
        };
        for (const f of flags) {
          declaredOptions.set(f, { flag: f, aliases: flags, location: loc });
        }
      }
    }
  }

  return {
    file: relativePath,
    language: "python-click",
    declaredOptions,
    parseCallLocations,
    isDynamicDelegation,
    delegationEvidence,
    renameHints
  };
}

/**
 * Statically parse Node.js / TypeScript CLI option declarations (node:util parseArgs, commander, yargs).
 * Zero module loading or execution.
 */
export function parseNodeTsCli(
  relativePath: string,
  content: string
): ParsedCliSpec | null {
  // A local function named parseArgs is not evidence of a closed node:util CLI.
  const importsUtil = /(?:from\s*|require\s*\(\s*)['"](?:node:)?util['"]/.test(content);
  const inlineOptions = /\bparseArgs\s*\(\s*\{[^{}]*\boptions\s*:\s*\{/.test(content);
  const usesParseArgs = (importsUtil || inlineOptions) && /\bparseArgs\s*\(/.test(content) &&
    !/\b(?:function\s+parseArgs\b|(?:let|const|var)\s+parseArgs\s*=\s*(?:function|\())/.test(content);
  const usesYargs = /\byargs\b/.test(content) && /\.option\s*\(/.test(content);
  const usesCommander = !usesYargs && /\.option\s*\(/.test(content);
  if (!usesParseArgs && !usesCommander && !usesYargs) {
    return null;
  }

  const { lines } = splitLinesPreserveInfo(content);
  const declaredOptions = new Map<string, DeclaredCliOption>();
  const parseCallLocations: SourceLocation[] = [];
  const delegationEvidence: SourceLocation[] = [];
  const renameHints: RenameHint[] = [];
  let isDynamicDelegation = false;

  const helpLoc: SourceLocation = { file: relativePath, line: 1, column: 1 };
  declaredOptions.set("-h", { flag: "-h", aliases: ["-h", "--help"], location: helpLoc });
  declaredOptions.set("--help", { flag: "--help", aliases: ["-h", "--help"], location: helpLoc });

  if (usesParseArgs) {
    // A single option descriptor may span lines. Track the key's original
    // position as matches advance, without repeatedly splitting the source.
    const optionKey = /(?<![\w-])['"]?([A-Za-z][A-Za-z0-9_-]*)['"]?\s*:\s*\{([^{}]*)\}/g;
    let lineIndex = 0;
    let lineStart = 0;
    for (const match of lines.join("\n").matchAll(optionKey)) {
      const [, key, body] = match;
      if (!key || !body || !/\btype\s*:\s*['"](?:string|boolean)['"]/.test(body)) continue;
      const offset = match.index;
      while (lineIndex < lines.length - 1 && lineStart + lines[lineIndex]!.length < offset) {
        lineStart += lines[lineIndex]!.length + 1;
        lineIndex++;
      }
      const short = body.match(/\bshort\s*:\s*['"]([A-Za-z])['"]/)?.[1];
      const aliases = short ? [`-${short}`, `--${key}`] : [`--${key}`];
      const location = {
        file: relativePath, line: lineIndex + 1, column: offset - lineStart + 1,
        snippet: lines[lineIndex]?.trim()
      };
      for (const flag of aliases) declaredOptions.set(flag, { flag, aliases, location });
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;

    const renameMatch = line.match(RENAME_COMMENT_RE);
    if (renameMatch && renameMatch[1] && renameMatch[2]) {
      renameHints.push({
        oldFlag: renameMatch[1],
        newFlag: renameMatch[2],
        location: {
          file: relativePath,
          line: lineNo,
          column: (renameMatch.index ?? 0) + 1,
          snippet: line.trim()
        }
      });
    }

    if (usesParseArgs) {
      if (/\bparseArgs\s*\(/.test(line)) {
        parseCallLocations.push({
          file: relativePath,
          line: lineNo,
          column: line.indexOf("parseArgs") + 1,
          snippet: line.trim()
        });
      }
      if (/strict\s*:\s*false/.test(line)) {
        isDynamicDelegation = true;
        delegationEvidence.push({
          file: relativePath,
          line: lineNo,
          column: 1,
          snippet: line.trim()
        });
      }
    }

    if (usesCommander) {
      const cmdMatch = line.match(/\.option\s*\(\s*(['"])([^'"]+)\1/);
      if (cmdMatch && cmdMatch[2]) {
        const specText = cmdMatch[2];
        const flags = specText.match(/--?[A-Za-z0-9][A-Za-z0-9_-]*/g) ?? [];
        if (flags.length > 0) {
          const loc: SourceLocation = {
            file: relativePath,
            line: lineNo,
            column: line.indexOf(".option") + 1,
            snippet: line.trim()
          };
          for (const f of flags) {
            declaredOptions.set(f, { flag: f, aliases: flags, location: loc });
          }
        }
      }
      if (/\.allowUnknownOption\s*\(|\.passThroughOptions\s*\(/.test(line)) {
        isDynamicDelegation = true;
        delegationEvidence.push({
          file: relativePath,
          line: lineNo,
          column: 1,
          snippet: line.trim()
        });
      }
      if (/\.parse\s*\(/.test(line)) {
        parseCallLocations.push({
          file: relativePath,
          line: lineNo,
          column: line.indexOf(".parse") + 1,
          snippet: line.trim()
        });
      }
    }
    if (usesYargs) {
      const yMatch = line.match(
        /\.option\s*\(\s*(['"])([A-Za-z0-9_-]+)\1\s*,\s*\{([^}]*)\}/
      );
      if (yMatch && yMatch[2]) {
        const key = yMatch[2];
        const longFlag = key.startsWith("-") ? key : `--${key}`;
        const aliasMatch = (yMatch[3] ?? "").match(/alias\s*:\s*(['"])([A-Za-z0-9_-]+)\1/);
        const aliases = aliasMatch?.[2]
          ? [
              aliasMatch[2].length === 1
                ? `-${aliasMatch[2]}`
                : `--${aliasMatch[2]}`,
              longFlag
            ]
          : [longFlag];
        const loc: SourceLocation = {
          file: relativePath,
          line: lineNo,
          column: line.indexOf(".option") + 1,
          snippet: line.trim()
        };
        for (const f of aliases) {
          declaredOptions.set(f, { flag: f, aliases, location: loc });
        }
      }
      if (/\.parse\s*\(|\.argv\b/.test(line)) {
        parseCallLocations.push({
          file: relativePath,
          line: lineNo,
          column: 1,
          snippet: line.trim()
        });
      }
      if (/\.strict\s*\(\s*false\s*\)/.test(line)) {
        isDynamicDelegation = true;
        delegationEvidence.push({
          file: relativePath,
          line: lineNo,
          column: 1,
          snippet: line.trim()
        });
      }
    }
  }

  return {
    file: relativePath,
    language: usesParseArgs
      ? "node-parseargs"
      : usesYargs
        ? "node-yargs"
        : "node-commander",
    declaredOptions,
    parseCallLocations,
    isDynamicDelegation,
    delegationEvidence,
    renameHints
  };
}

export function extractDocFlagUsages(
  sourceFile: string,
  lines: string[],
  startLineNumber: number
): DocFlagUsage[] {
  const usages: DocFlagUsage[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineNo = startLineNumber + i;
    // Skip markdown table dividers or headings like "---"
    if (/^\s*[-=*_]{3,}\s*$/.test(line)) {
      continue;
    }
    DOC_FLAG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = DOC_FLAG_RE.exec(line)) !== null) {
      const flag = m[1];
      if (!flag) continue;
      // Exclude markdown list bullets like "- a" (single dash followed by space)
      const col = m.index + m[0].indexOf(flag) + 1;
      usages.push({
        flag,
        location: {
          file: sourceFile,
          line: lineNo,
          column: col,
          snippet: line.trim()
        }
      });
    }
  }
  return usages;
}

export function analyzeSkillCliDrift(
  skill: SkillRecord,
  readOverride?: (res: SkillResource) => string | null
): CliDriftAnalysis {
  const specs: ParsedCliSpec[] = [];
  const scriptsByPath = new Map<string, string>();

  for (const res of skill.resources) {
    if (!res.readable) continue;
    const lower = res.skillRelativePath.toLowerCase();
    const isPy = lower.endsWith(".py");
    const isJsTs =
      lower.endsWith(".js") ||
      lower.endsWith(".mjs") ||
      lower.endsWith(".cjs") ||
      lower.endsWith(".ts") ||
      lower.endsWith(".mts");
    if (!isPy && !isJsTs) continue;

    let content: string | null = null;
    if (readOverride) {
      content = readOverride(res);
    } else {
      try {
        content = fs.readFileSync(res.absolutePath, "utf8");
      } catch {
        content = null;
      }
    }
    if (!content) continue;

    const parsed = isPy
      ? (parsePythonArgparse(res.relativePath, content) ??
        parsePythonClick(res.relativePath, content))
      : parseNodeTsCli(res.relativePath, content);
    if (parsed) {
      specs.push(parsed);
      scriptsByPath.set(res.skillRelativePath, parsed.file);
    }
  }

  if (specs.length === 0 || !skill.entryFile) {
    return {
      specs,
      usages: [],
      confirmedUnknown: [],
      unverifiableDynamic: []
    };
  }

  const attributed = findScriptFlagUsages(
    skill.entryFile,
    skill.body.lines,
    skill.body.startLine,
    scriptsByPath
  );
  const confirmedUnknown: CliDriftAnalysis["confirmedUnknown"] = [];
  const unverifiableDynamic: CliDriftAnalysis["unverifiableDynamic"] = [];
  const specsByFile = new Map(specs.map((spec) => [spec.file, spec]));

  function classify(usage: DocFlagUsage, spec: ParsedCliSpec): void {
    if (spec.declaredOptions.has(usage.flag)) return;
    if (spec.isDynamicDelegation) {
      unverifiableDynamic.push({ usage, spec });
    } else if (spec.parseCallLocations.length > 0) {
      const renameHint = spec.renameHints.find((hint) => hint.oldFlag === usage.flag);
      confirmedUnknown.push({ usage, spec, renameHint });
    }
  }

  // An option-only instruction can refer to the skill's sole CLI. Require
  // a declared option on the same line or an explicit rename to confirm drift.
  const soleSpec = specs.length === 1 ? specs[0] : undefined;
  if (soleSpec) {
    let inFence = false;
    for (const [index, line] of skill.body.lines.entries()) {
      if (/^\s*(?:`{3,}|~{3,})/.test(line)) inFence = !inFence;
      if (inFence || !OPTION_INSTRUCTION.test(line) || /[`;&|<>]/.test(line)) continue;
      // Stop at a new prose clause. A later command can have its own options.
      const clause = line.split(/\s+(?:and|or)\s+(?!-)|[。；]|[.!?]\s/i, 1)[0] ?? "";
      const lineUsages = extractDocFlagUsages(skill.entryFile, [clause], skill.body.startLine + index);
      const hasDeclaredOption = lineUsages.some(({ flag }) =>
        Boolean(soleSpec.declaredOptions.get(flag)?.location.snippet)
      );
      for (const usage of lineUsages) {
        if (hasDeclaredOption || soleSpec.isDynamicDelegation ||
          soleSpec.renameHints.some(({ oldFlag, newFlag }) =>
            oldFlag === usage.flag && soleSpec.declaredOptions.has(newFlag)
          )) {
          attributed.push({ usage, scriptFile: soleSpec.file });
        }
      }
    }
  }

  attributed.sort((a, b) => a.usage.location.line - b.usage.location.line ||
    (a.usage.location.column ?? 0) - (b.usage.location.column ?? 0));
  for (const { usage, scriptFile } of attributed) {
    const spec = specsByFile.get(scriptFile);
    if (spec) classify(usage, spec);
  }

  return {
    specs,
    usages: attributed.map(({ usage }) => usage),
    confirmedUnknown,
    unverifiableDynamic
  };
}
