import path from "node:path";
import type { DocFlagUsage } from "./cliDrift.js";

// Keep raw token offsets for Markdown evidence, while resolving quoted paths
// and escaped spaces as shell words.
const SHELL_TOKEN = /\s+|&&|\|\||<<-?|<[^<>\s]+>|[;&|<>]|#[^\n]*|(?:[^\s;&|<>"'\\`()]|\\[^\n]|"[^"\n]*"|'[^'\n]*')+/gy;
const SHELL_FENCE = /^(?:bash|sh|shell|zsh|console|terminal|text|plaintext|shell-session|bash-session)?$/i;
const PYTHON = /^python(?:\d+(?:\.\d+)?)?$/;
const NODE = /^(?:node(?:js)?|tsx|ts-node)$/;
const OPTION = /^(--[A-Za-z][A-Za-z0-9_-]*|-[A-Za-z])(?:=|$)/;

interface ShellWord {
  value: string;
  offset: number;
}

interface ShellContext {
  cwd: string | null;
  hereDoc?: { delimiter: string; stripTabs: boolean };
}

function* shellCommands(text: string, context: ShellContext): Generator<ShellWord[]> {
  const tokens = new RegExp(SHELL_TOKEN);
  let words: ShellWord[] = [];
  let redirected = false;
  let hereDoc: string | undefined;
  let end = 0;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(text)) !== null) {
    end = tokens.lastIndex;
    const raw = match[0];
    if (/^\s/.test(raw)) continue;
    if (raw.startsWith("#")) break;
    if (/^[;&|]/.test(raw)) {
      yield words;
      words = [];
      redirected = false;
    } else if (raw.startsWith("<<")) {
      hereDoc = raw;
    } else if (raw === "<" || raw === ">") {
      redirected = true;
    } else {
      const value = raw.replace(/"([^"\n]*)"|'([^'\n]*)'|\\([^\n])/g,
        (_match, double, single, escaped) => double ?? single ?? escaped);
      if (hereDoc) {
        context.hereDoc = { delimiter: value, stripTabs: hereDoc === "<<-" };
        hereDoc = undefined;
      } else if (redirected) {
        redirected = false;
      } else {
        words.push({ value, offset: match.index });
      }
    }
  }
  // An unsupported construct (such as command substitution) makes the
  // current command ambiguous. Commands completed before it are still valid.
  if (end === text.length || match !== null) yield words;
}

function scriptIndex(words: ShellWord[]): number {
  let index = words[0]?.value === "$" ? 1 : 0;
  while (/^\w+=/.test(words[index]?.value ?? "")) index += 1;
  const command = words[index]?.value ?? "";
  const executable = path.posix.basename(command);
  const python = PYTHON.test(executable);
  if (!python && !NODE.test(executable)) return command.includes("/") ? index : -1;

  for (index += 1; words[index]?.value.startsWith("-"); index += 1) {
    const option = words[index]?.value ?? "";
    if (option === "--") {
      index += 1;
      break;
    }
    if (python) {
      if (/^-[WX]$/.test(option)) index += 1;
      else if (!/^-(?:[WX].+|[bBdEiIOPqRsSuvx]+)$/.test(option)) return -1;
    } else if (/^(?:--(?:experimental-)?loader|--import|--require|-r)$/.test(option)) {
      index += 1;
    } else if (!/^--(?:no-warnings|enable-source-maps|(?:experimental-)?loader=.+|import=.+|require=.+)$/.test(option)) {
      return -1;
    }
  }
  const script = words[index]?.value ?? "";
  return (python ? /\.py$/i : /\.(?:[cm]?js|m?ts)$/i).test(script) ? index : -1;
}

function localPath(cwd: string | null, target: string): string | null {
  if (cwd === null || !target || path.posix.isAbsolute(target) ||
    /^~|[$`*?\[\]{}<>]/.test(target)) return null;
  const resolved = path.posix.join(cwd, target);
  return resolved === ".." || resolved.startsWith("../") ? null : resolved;
}

export function findScriptFlagUsages(
  sourceFile: string,
  lines: string[],
  startLine: number,
  scriptsByPath: ReadonlyMap<string, string>
): Array<{ usage: DocFlagUsage; scriptFile: string }> {
  const result: Array<{ usage: DocFlagUsage; scriptFile: string }> = [];

  function collect(text: string, firstLine: number, firstColumn: number,
    context: ShellContext = { cwd: "." }): void {
    for (const words of shellCommands(text, context)) {
      if (context.cwd === null) break;
      const command = words[0]?.value === "$" ? 1 : 0;
      if (words[command]?.value === "cd") {
        const dir = words[command + 1]?.value;
        context.cwd = dir && !dir.startsWith("-") && words.length === command + 2
          ? localPath(context.cwd, dir) : null;
        continue;
      }
      const index = scriptIndex(words);
      const script = words[index]?.value;
      const resolved = script && localPath(context.cwd, script);
      const scriptFile = resolved && scriptsByPath.get(resolved);
      if (!scriptFile) continue;
      for (const word of words.slice(index + 1)) {
        if (word.value === "--") break;
        const flag = word.value.match(OPTION)?.[1];
        if (!flag) continue;
        const prefix = text.slice(0, word.offset);
        const line = firstLine + prefix.split("\n").length - 1;
        const column = prefix.length - prefix.lastIndexOf("\n") +
          (line === firstLine ? firstColumn : 0) + (text[word.offset] === "-" ? 0 : 1);
        result.push({ scriptFile, usage: { flag, location: {
          file: sourceFile,
          line: startLine + line,
          column,
          snippet: lines[line]?.trim() ?? ""
        } } });
      }
    }
  }

  let fence: (ShellContext & { marker: string; shell: boolean }) | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const marker = line.match(/^\s*(`{3,}|~{3,})\s*(\S*)/);
    if (marker?.[1]) {
      if (!fence) {
        fence = { cwd: ".", marker: marker[1], shell: SHELL_FENCE.test(marker[2] ?? "") };
        continue;
      }
      if (marker[1].startsWith(fence.marker) && !marker[2]) {
        fence = undefined;
        continue;
      }
    }
    if (fence && !fence.shell) continue;
    if (fence?.hereDoc) {
      const { stripTabs, delimiter } = fence.hereDoc;
      if ((stripTabs ? line.replace(/^\t+/, "") : line) === delimiter) delete fence.hereDoc;
      continue;
    }

    const firstLine = i;
    let text = line;
    while (/\s\\\s*$/.test(text) && i + 1 < lines.length) {
      i += 1;
      text = text.replace(/\\\s*$/, " ") + "\n" + (lines[i] ?? "");
    }
    if (fence) {
      collect(text, firstLine, 0, fence);
    } else {
      const spans = [...text.matchAll(/(`+)([^`]+)\1/g)];
      if (spans.length === 0) collect(text, firstLine, 0);
      for (const span of spans) {
        collect(span[2] ?? "", firstLine, (span.index ?? 0) + (span[1]?.length ?? 0));
      }
    }
  }
  return result;
}
