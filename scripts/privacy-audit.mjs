#!/usr/bin/env node
/**
 * SP-58: Pre-publish privacy & Git history audit script.
 * Inspects tracked/untracked project files and Git commit history for private paths,
 * personal identifiers, secrets, or raw private reports. Never rewrites Git history.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const EXCLUDE_DIRS = new Set([".git", "node_modules", "dist", ".test-dist"]);
const SELF_SCRIPT = "scripts/privacy-audit.mjs";

const SENSITIVE_PATTERNS = [
  { name: "macOS-home-path", re: /\/Users\/[A-Za-z0-9._-]+\//g },
  { name: "linux-home-path", re: /\/home\/[A-Za-z0-9._-]+\//g },
  { name: "windows-user-path", re: /C:\\Users\\[A-Za-z0-9._-]+\\/gi },
  { name: "api-key-like", re: /\b(?:sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35})\b/g },
  { name: "private-backup-ref", re: /skills?[-_]?backup/gi }
];

function scanWorkingTree() {
  const findings = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (EXCLUDE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(ROOT, full).split(path.sep).join("/");
      if (rel === SELF_SCRIPT) continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        let text;
        try {
          text = fs.readFileSync(full, "utf8");
        } catch {
          continue;
        }
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i] ?? "";
          for (const pat of SENSITIVE_PATTERNS) {
            pat.re.lastIndex = 0;
            if (pat.re.test(line)) {
              findings.push({
                scope: "working-tree",
                file: rel,
                line: i + 1,
                pattern: pat.name
              });
            }
          }
        }
      }
    }
  }
  walk(ROOT);
  return findings;
}

function scanGitHistory() {
  const findings = [];
  try {
    const logOut = execFileSync(
      "git",
      ["log", "--all", "--pretty=format:%H %s", "-p"],
      { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }
    );
    const lines = logOut.split(/\r?\n/);
    let currentCommit = "";
    let currentFile = "";
    for (const line of lines) {
      if (/^[0-9a-f]{40}\s/.test(line)) {
        currentCommit = line.slice(0, 12);
        currentFile = "";
        continue;
      }
      const diffMatch = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      if (diffMatch && diffMatch[2]) {
        currentFile = diffMatch[2];
        continue;
      }
      if (currentFile === SELF_SCRIPT) continue;
      if (!line.startsWith("+") || line.startsWith("+++")) continue;
      for (const pat of SENSITIVE_PATTERNS) {
        pat.re.lastIndex = 0;
        if (pat.re.test(line)) {
          findings.push({
            scope: "git-history",
            commit: currentCommit,
            file: currentFile,
            pattern: pat.name
          });
        }
      }
    }
  } catch (err) {
    findings.push({
      scope: "git-history",
      pattern: "git-log-error",
      detail: err instanceof Error ? err.message : String(err)
    });
  }
  return findings;
}

function checkGitAuthorMetadata() {
  try {
    const authors = execFileSync(
      "git",
      ["log", "--all", "--format=%an <%ae>"],
      { encoding: "utf8" }
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    return Array.from(new Set(authors));
  } catch {
    return [];
  }
}

const workingTreeFindings = scanWorkingTree();
const gitHistoryFindings = scanGitHistory();
const gitAuthors = checkGitAuthorMetadata();

const report = {
  workingTreeClean: workingTreeFindings.length === 0,
  gitHistoryContentClean: gitHistoryFindings.length === 0,
  workingTreeFindings,
  gitHistoryFindings,
  gitAuthorMetadataNotice:
    gitAuthors.length > 0
      ? "Review git commit author metadata before changing repository visibility (never auto-rewritten)."
      : null,
  gitAuthorCount: gitAuthors.length
};

console.log(JSON.stringify(report, null, 2));
if (workingTreeFindings.length > 0 || gitHistoryFindings.length > 0) {
  process.exitCode = 1;
}
