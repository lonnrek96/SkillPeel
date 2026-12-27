import fs from "node:fs";
import path from "node:path";
import { readSnapshotFile } from "../core/tracking/snapshot.js";

const statOptions = { bigint: true, throwIfNoEntry: false } as const;

// Creating cache directories can make new/../baseline.json reachable, even
// through a dangling symlink. Follow each link before applying the next "..".
function prospectivePath(file: string, base = process.cwd(), links = new Set<string>()): string {
  const { root } = path.parse(file);
  let target = root ? path.resolve(root) : base;
  const separator = path.sep === "\\" ? /[\\/]/ : "/";
  for (const part of file.slice(root.length).split(separator)) {
    target = path.join(target, part);
    if (!fs.lstatSync(target, statOptions)?.isSymbolicLink()) continue;
    if (links.has(target)) throw new Error("Circular output link.");
    links.add(target);
    const resolved = prospectivePath(fs.readlinkSync(target), path.dirname(target), links);
    links.delete(target);
    target = resolved;
  }
  return target;
}

/** Read the input and check both writers before starting even a cached scan. */
export function readBaseline(baselinePath: string, snapshotOut?: string, cacheFile?: string) {
  const baseline = readSnapshotFile(baselinePath);
  const input = fs.statSync(baselinePath, { bigint: true });
  for (const [flag, file] of [["--snapshot-out", snapshotOut], ["--cache", cacheFile]] as const) {
    if (!file) continue;
    let output: fs.BigIntStats | undefined;
    try {
      output = fs.statSync(file, statOptions) ?? fs.statSync(prospectivePath(file), statOptions);
    } catch {
      throw new Error(`Cannot safely resolve ${flag} against --baseline. Check the output path and its links.`);
    }
    if (output && output.dev === input.dev && output.ino === input.ino) {
      throw new Error(`${flag} must use a different file from --baseline.`);
    }
  }
  return baseline;
}
