import { isMap, isScalar, LineCounter, parseDocument } from "yaml";
import type {
  FrontmatterField,
  FrontmatterResult,
  HermesReference,
  ParseIssue,
  ParseStatus,
  PlatformKind,
  SkillRecord,
  SkillResource
} from "../model/types.js";
import { splitLinesPreserveInfo } from "../utils/paths.js";
import { extractMarkdownReferences } from "./markdownRefs.js";

const FRONTMATTER_OPEN_RE = /^---\s*$/;
const FRONTMATTER_CLOSE_RE = /^(---|\.\.\.)\s*$/;

export interface ParseSkillInput {
  id: string;
  dirName: string;
  rootRelativePath: string;
  entryFile: string;
  content: string;
  platform?: PlatformKind;
  scope?: string;
  resources?: SkillResource[];
  directories?: SkillResource[];
}

// The caller must explicitly identify a Hermes project export. Standard
// discovery never passes SKILL.md through this non-entry format.
function hermesReference(input: ParseSkillInput, lines: string[]): HermesReference | undefined {
  if (input.platform !== "hermes" || lines[0] !== "<!-- skillhub:hermes reference skill body -->" ||
      lines[2] !== "# Hermes Reference Skill" || lines[4] !== "- This file is generated reference material for Hermes.") return;
  const separator = lines.slice(0, 20).indexOf("---");
  if (separator < 5) return;
  const marker = /^<!-- skillhub:skill name="([a-z0-9]+(?:-[a-z0-9]+)*)" version="(\d+\.\d+\.\d+)" -->$/.exec(
    lines[separator + 2] ?? ""
  );
  const name = marker?.[1];
  const version = marker?.[2];
  if (!name || !version || name === "skill" || name.length > 64 || lines[separator + 3] !== "# " + name) return;
  if (input.entryFile !== name + ".md" && input.entryFile !== ".hermes/skills/" + name + ".md") return;
  return { kind: "hermes-reference", name, version };
}

export function parseSkillDocument(input: ParseSkillInput): SkillRecord {
  const { lines, lineEnding } = splitLinesPreserveInfo(input.content);
  const reference = hermesReference(input, lines);
  const parseIssues: ParseIssue[] = [];
  const fields: Record<string, FrontmatterField> = {};

  let frontmatter: FrontmatterResult;
  let bodyStartLine = 1;
  let bodyLines = lines;

  if (reference) {
    frontmatter = {
      status: "not-applicable", raw: null, startLine: null, endLine: null,
      data: null, fields: {}, errors: []
    };
  } else if (lines.length > 0 && FRONTMATTER_OPEN_RE.test(lines[0] ?? "")) {
    let closeIdx = -1;
    for (let i = 1; i < lines.length; i += 1) {
      if (FRONTMATTER_CLOSE_RE.test(lines[i] ?? "")) {
        closeIdx = i;
        break;
      }
    }

    if (closeIdx === -1) {
      const issue: ParseIssue = {
        code: "unclosed-frontmatter",
        message: "YAML frontmatter opening '---' is missing a closing '---'.",
        location: {
          file: input.entryFile,
          line: 1,
          column: 1,
          snippet: lines[0] ?? "---"
        }
      };
      parseIssues.push(issue);
      frontmatter = {
        status: "unclosed",
        raw: lines.slice(1).join("\n"),
        startLine: 1,
        endLine: null,
        data: null,
        fields: {},
        errors: [issue]
      };
      bodyStartLine = 1;
      bodyLines = [];
    } else {
      const yamlLines = lines.slice(1, closeIdx);
      const rawYaml = yamlLines.join("\n");
      const startLine = 1;
      const endLine = closeIdx + 1;
      bodyStartLine = closeIdx + 2;
      bodyLines = lines.slice(closeIdx + 1);

      if (rawYaml.trim() === "") {
        frontmatter = {
          status: "empty",
          raw: rawYaml,
          startLine,
          endLine,
          data: {},
          fields: {},
          errors: []
        };
      } else {
        const lineCounter = new LineCounter();
        const doc = parseDocument(rawYaml, {
          lineCounter,
          uniqueKeys: true,
          prettyErrors: false
        });

        if (doc.errors.length > 0) {
          const yamlIssues: ParseIssue[] = doc.errors.map((err) => {
            const offset = err.pos?.[0] ?? 0;
            const pos = lineCounter.linePos(offset);
            const fileLine = 1 + pos.line;
            return {
              code: "invalid-yaml",
              message: err.message.split("\n")[0] ?? "Invalid YAML syntax.",
              location: {
                file: input.entryFile,
                line: fileLine,
                column: pos.col,
                snippet: (lines[fileLine - 1] ?? "").trim()
              }
            };
          });
          parseIssues.push(...yamlIssues);
          frontmatter = {
            status: "invalid",
            raw: rawYaml,
            startLine,
            endLine,
            data: null,
            fields: {},
            errors: yamlIssues
          };
        } else if (!isMap(doc.contents)) {
          const issue: ParseIssue = {
            code: "non-mapping-frontmatter",
            message: "YAML frontmatter must be a key-value mapping.",
            location: {
              file: input.entryFile,
              line: 2,
              column: 1,
              snippet: (lines[1] ?? "").trim()
            }
          };
          parseIssues.push(issue);
          frontmatter = {
            status: "invalid",
            raw: rawYaml,
            startLine,
            endLine,
            data: null,
            fields: {},
            errors: [issue]
          };
        } else {
          const dataObj: Record<string, unknown> = {};
          for (const pair of doc.contents.items) {
            if (!isScalar(pair.key) || typeof pair.key.value !== "string") {
              continue;
            }
            const keyName = pair.key.value;
            const jsValue = doc.get(keyName, false);
            dataObj[keyName] = jsValue;

            const keyStartOffset = pair.key.range?.[0] ?? 0;
            const keyPos = lineCounter.linePos(keyStartOffset);
            const fileLine = 1 + keyPos.line;

            const valueEndOffset =
              pair.value && "range" in pair.value && Array.isArray(pair.value.range)
                ? pair.value.range[1]
                : pair.key.range?.[1] ?? keyStartOffset;
            const endPos = lineCounter.linePos(
              Math.max(keyStartOffset, valueEndOffset - 1)
            );
            const endFileLine = 1 + endPos.line;

            fields[keyName] = {
              key: keyName,
              value: jsValue,
              location: {
                file: input.entryFile,
                line: fileLine,
                column: keyPos.col,
                endLine: endFileLine,
                snippet: (lines[fileLine - 1] ?? "").trim()
              }
            };
          }

          frontmatter = {
            status: "ok",
            raw: rawYaml,
            startLine,
            endLine,
            data: dataObj,
            fields,
            errors: []
          };
        }
      }
    }
  } else {
    const issue: ParseIssue = {
      code: "missing-frontmatter",
      message: "SKILL.md is missing YAML frontmatter delimited by '---'.",
      location: {
        file: input.entryFile,
        line: 1,
        column: 1,
        snippet: (lines[0] ?? "").trim()
      }
    };
    parseIssues.push(issue);
    frontmatter = {
      status: "missing",
      raw: null,
      startLine: null,
      endLine: null,
      data: null,
      fields: {},
      errors: [issue]
    };
  }

  let parseStatus: ParseStatus = "ok";
  if (frontmatter.status === "missing") {
    parseStatus = "missing-frontmatter";
  } else if (
    frontmatter.status === "invalid" ||
    frontmatter.status === "unclosed"
  ) {
    parseStatus = "invalid-frontmatter";
  }

  const references = extractMarkdownReferences(
    input.entryFile,
    bodyLines,
    bodyStartLine
  );

  return {
    id: input.id,
    ...(reference && { reference }),
    dirName: input.dirName,
    rootRelativePath: input.rootRelativePath,
    entryFile: input.entryFile,
    platform: input.platform ?? "agent-skills",
    scope: input.scope ?? "local",
    parseStatus,
    parseIssues,
    lineEnding,
    frontmatter,
    body: {
      text: bodyLines.join("\n"),
      startLine: bodyStartLine,
      lines: bodyLines
    },
    resources: input.resources ?? [],
    directories: input.directories,
    references
  };
}
