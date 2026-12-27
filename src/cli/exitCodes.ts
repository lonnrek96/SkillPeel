import type { ScanReport } from "../core/model/types.js";

/** No confirmed blocking (P0/P1) defects and scan completed. */
export const EXIT_PASS = 0;

/** Scan completed and found one or more confirmed blocking (P0/P1) defects. */
export const EXIT_NEEDS_FIX = 1;

/** Invalid usage, target inaccessible, skipped unreadable files, or rule execution failure. */
export const EXIT_INCOMPLETE_OR_ERROR = 2;

export function exitCodeForReport(report: ScanReport): number {
  if (report.outcome === "error" || report.outcome === "incomplete") {
    return EXIT_INCOMPLETE_OR_ERROR;
  }
  if (report.outcome === "needs-fix") {
    return EXIT_NEEDS_FIX;
  }
  return EXIT_PASS;
}
