import type { ScanReport } from "../core/model/types.js";

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      const val = obj[key];
      if (val !== undefined) {
        sorted[key] = sortKeysDeep(val);
      }
    }
    return sorted;
  }
  return value;
}

export function formatJsonReport(report: ScanReport, pretty = true): string {
  const normalized = sortKeysDeep(report);
  return (
    JSON.stringify(normalized, null, pretty ? 2 : undefined) + "\n"
  );
}
