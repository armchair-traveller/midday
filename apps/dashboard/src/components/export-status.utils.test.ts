import { describe, expect, it } from "bun:test";
import {
  EXPORT_SHARE_OPTIONS,
  extractExportResult,
  SECONDS_PER_DAY,
} from "./export-status.utils";

describe("EXPORT_SHARE_OPTIONS expireIn durations", () => {
  it("uses duration in seconds rather than Unix epoch timestamps", () => {
    const byLabel = Object.fromEntries(
      EXPORT_SHARE_OPTIONS.map((option) => [option.label, option.expireIn]),
    );

    expect(byLabel["Expire in 1 week"]).toBe(7 * SECONDS_PER_DAY);
    expect(byLabel["Expire in 1 month"]).toBe(30 * SECONDS_PER_DAY);
    expect(byLabel["Expire in 1 year"]).toBe(365 * SECONDS_PER_DAY);

    // Guard against regression back to Unix epoch seconds (~1.7e9 -> 57+ years)
    for (const option of EXPORT_SHARE_OPTIONS) {
      expect(option.expireIn).toBeGreaterThan(0);
      expect(option.expireIn).toBeLessThanOrEqual(366 * SECONDS_PER_DAY);
    }
  });
});

describe("extractExportResult", () => {
  it("extracts result from transactions.export payload", () => {
    const extracted = extractExportResult({
      filePath: ["team-1", "exports", "transactions-123.zip"],
      fullPath: "team-1/exports/transactions-123.zip",
      fileName: "transactions-123.zip",
      totalItems: 42,
    });

    expect(extracted).toEqual({
      filePath: ["team-1", "exports", "transactions-123.zip"],
      fullPath: "team-1/exports/transactions-123.zip",
      fileName: "transactions-123.zip",
      totalItems: 42,
    });
  });

  it("extracts result from exportAllData inline result payload with string filePath and totalItems", () => {
    const extracted = extractExportResult({
      filePath: "team-1/exports/midday-export-2026-12-15.zip",
      fullPath: "team-1/exports/midday-export-2026-12-15.zip",
      fileName: "midday-export-2026-12-15.zip",
      totalItems: 128,
    });

    expect(extracted).toEqual({
      filePath: "team-1/exports/midday-export-2026-12-15.zip",
      fullPath: "team-1/exports/midday-export-2026-12-15.zip",
      fileName: "midday-export-2026-12-15.zip",
      totalItems: 128,
    });
  });

  it("extracts result from exportAllData payload even without totalItems", () => {
    const extracted = extractExportResult({
      id: "export-all-1",
      status: "completed",
      fullPath: "team-1/exports/midday-export-2026-04-01.zip",
      fileName: "midday-export-2026-04-01.zip",
    });

    expect(extracted).toEqual({
      fullPath: "team-1/exports/midday-export-2026-04-01.zip",
      fileName: "midday-export-2026-04-01.zip",
      totalItems: undefined,
      filePath: undefined,
    });
  });

  it("derives fileName from fullPath when omitted and returns undefined without fullPath", () => {
    expect(
      extractExportResult({ fullPath: "team-1/exports/backup.zip" }),
    ).toEqual({
      fullPath: "team-1/exports/backup.zip",
      fileName: "backup.zip",
      totalItems: undefined,
      filePath: undefined,
    });
    expect(extractExportResult({ status: "completed" })).toBeUndefined();
    expect(extractExportResult(null)).toBeUndefined();
  });
});
