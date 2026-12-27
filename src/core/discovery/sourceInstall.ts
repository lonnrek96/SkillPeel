import fs from "node:fs";
import path from "node:path";
import type { SkillRecord } from "../model/types.js";
import { splitLinesPreserveInfo } from "../utils/paths.js";

const RESERVED = /^(?:destination|target|source|shutil|pathlib|tempfile|zipfile)$/;

// Recognize only a staged Python copy with two matching literal directory
// names. This is a source-layout hint, never proof of runtime installation.
export function detectSourceInstall(skill: SkillRecord, directory: string): SkillRecord["installTarget"] {
  const name = skill.frontmatter.data?.name;
  if (typeof name !== "string" || name === skill.dirName || name.length > 64 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ||
      !["tools", "src"].includes(path.basename(path.dirname(directory)))) return;
  const installer = skill.resources.find(r => r.skillRelativePath === "install.py");
  if (!installer?.readable || installer.sizeBytes > 256 * 1024 ||
      installer.absolutePath !== path.join(directory, "install.py")) return;
  let lines: string[];
  try {
    if (!fs.lstatSync(path.join(directory, "SKILL.md")).isFile() ||
        !fs.lstatSync(installer.absolutePath).isFile()) return;
    lines = splitLinesPreserveInfo(fs.readFileSync(installer.absolutePath, "utf8")).lines;
  } catch {
    return;
  }

  // Do not match examples inside strings, nested functions or continued lines.
  if (lines[0]?.match(/^(?:"""[^"]*"""|'''[^']*''')$/)) lines[0] = "";
  if (lines.some(line => /"""|'''|\\$|\t/.test(line))) return;
  const code = lines.map((line, i) => ({ text: line.trimEnd(), line: i + 1 }))
    .filter(row => row.text && !row.text.trimStart().startsWith("#"));
  const start = code.findIndex(row => /^def install\(/.test(row.text));
  const argument = /^def install\(([a-zA-Z_]\w*),\s*destination\):$/.exec(code[start]?.text ?? "")?.[1];
  const imports = code.slice(0, start).map(row => row.text);
  if (!argument || RESERVED.test(argument) ||
      !imports.every(line => /^import \w+$/.test(line)) ||
      !imports.includes("import shutil") || !imports.includes("import pathlib") ||
      code.filter(row => /^def install\b/.test(row.text)).length !== 1) return;

  const end = code.findIndex((row, i) => i > start && !row.text.startsWith(" "));
  const body = code.slice(start + 1, end < 0 ? undefined : end);
  if (/^    destination\s*=\s*pathlib\.Path\(destination\)(?:\.expanduser\(\))?(?:\.resolve\(\))?$/.test(body[0]?.text ?? "")) {
    body.shift();
  }
  const target = body.shift();
  if (!target || /^    target\s*=\s*destination\s*\/\s*(['"])([a-z0-9-]+)\1$/.exec(target.text)?.[2] !== name) return;
  if (body[0]?.text === "    if target.exists():") {
    body.shift();
    if (!/^        raise \w+\([^;]*\)$/.test(body.shift()?.text ?? "")) return;
  }

  // Accept either the input staging directory or a temporary directory
  // bound by a context manager. Do not infer a source from an arbitrary name.
  const context = /^    with zipfile\.ZipFile\((\w+)\) as (\w+),\s*tempfile\.TemporaryDirectory\(\) as (\w+):$/
    .exec(body[0]?.text ?? "");
  const temporary = context?.[3];
  let indent = "    ";
  if (temporary) {
    const archive = context?.[2];
    if (!archive || !imports.includes("import tempfile") || !imports.includes("import zipfile") ||
        context?.[1] !== argument || RESERVED.test(temporary) || RESERVED.test(archive) || archive === temporary) return;
    indent += "    ";
    body.shift();
    // Archive validation may precede staging, but must not change the
    // relevant bindings or make the copy conditional.
    const index = body.findIndex(row => /^        source\s*=/.test(row.text));
    const validation = body.slice(0, index);
    if (index < 0 || validation.pop()?.text !== indent + archive + ".extractall(" + temporary + ")") return;
    if (validation.some(({ text }) => !text.startsWith(indent) || text.includes(temporary) ||
        /\b(?:source|target|copytree|shutil|pathlib(?!\.PurePosixPath)|return|yield|def|class)\b/.test(text) ||
        /^        raise\b/.test(text))) return;
    body.splice(0, index);
  }
  const staged = /^source\s*=\s*pathlib\.Path\((\w+)\)\s*\/\s*(['"])([a-z0-9-]+)\2$/
    .exec(unindent(body.shift()?.text, indent));
  if (!staged || staged[1] !== (temporary ?? argument) || staged[3] !== name) return;

  // Accept only a contiguous guard and copy at the source assignment's
  // indentation. Conditional copies and ambiguous rebinding stay blocking.
  const tail = body.map(row => row.text);
  if (!/^if not \(source\s*\/\s*(['"])SKILL\.md\1\)\.is_file\(\):$/.test(unindent(tail.shift(), indent)) ||
      !/^    raise \w+\([^;]*\)$/.test(unindent(tail.shift(), indent))) return;
  if (/^destination\.mkdir\([\w=, ]*\)$/.test(unindent(tail[0], indent))) tail.shift();
  if (!/^shutil\.copytree\(source,\s*target\)$/.test(unindent(tail.shift(), indent)) ||
      tail.some(line => line !== "    print(target)")) return;
  return { name, location: { file: installer.relativePath, line: target.line } };
}

function unindent(line: string | undefined, indent: string): string {
  return line?.startsWith(indent) ? line.slice(indent.length) : "";
}
