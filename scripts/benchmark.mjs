#!/usr/bin/env node
/**
 * SP-37: Reproducible performance & memory benchmark across synthetic skill libraries.
 * Usage: npm run build && node scripts/benchmark.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { inspectTarget, inspectTargetWithCache } from "../dist/index.js";

function createSyntheticLibrary(root, count) {
  for (let i = 0; i < count; i += 1) {
    const name = `skill-${String(i).padStart(4, "0")}`;
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "SKILL.md"),
      [
        "---",
        `name: ${name}`,
        `description: Synthetic benchmark skill number ${i} for performance verification.`,
        "---",
        `# Skill ${i}`,
        `See [guide](docs/guide.md) for steps.`,
        i % 10 === 0 ? "Missing [broken](docs/missing.md) link." : "All links intact."
      ].join("\n") + "\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "docs", "guide.md"),
      `# Guide ${i}\n\nSteps for skill ${i}.\n`,
      "utf8"
    );
  }
}

const sizes = [20, 100, 250];
const results = [];

for (const size of sizes) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `skillpeel-bench-${size}-`));
  const cacheFile = path.join(tmp, ".cache.json");
  const skillsDir = path.join(tmp, "skills");
  try {
    fs.mkdirSync(skillsDir, { recursive: true });
    createSyntheticLibrary(skillsDir, size);

    const t0 = performance.now();
    const full = inspectTarget(skillsDir, { mode: "scan" });
    const fullMs = performance.now() - t0;

    // Prime cache then measure warm incremental hit
    inspectTargetWithCache(skillsDir, { mode: "scan", cacheFile });
    const t1 = performance.now();
    const warm = inspectTargetWithCache(skillsDir, { mode: "scan", cacheFile });
    const warmMs = performance.now() - t1;

    const mem = process.memoryUsage();
    results.push({
      skills: size,
      findings: full.summary.findingsTotal,
      fullScanMs: Number(fullMs.toFixed(2)),
      warmCacheMs: Number(warmMs.toFixed(2)),
      cacheHit: warm.cacheHit,
      rssMb: Number((mem.rss / 1024 / 1024).toFixed(1)),
      heapUsedMb: Number((mem.heapUsed / 1024 / 1024).toFixed(1))
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log(
  JSON.stringify(
    {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      results
    },
    null,
    2
  )
);
