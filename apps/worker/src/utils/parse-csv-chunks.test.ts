import { describe, expect, test } from "bun:test";
import { parseCsvChunks } from "./parse-csv-chunks";

describe("parseCsvChunks", () => {
  test("awaits asynchronous chunk processing before completing", async () => {
    const rows: Array<Record<string, string>> = [];

    await parseCsvChunks("date,amount\n2026-08-09,42", async (chunk) => {
      await Promise.resolve();
      rows.push(...chunk.data);
    });

    expect(rows).toEqual([{ date: "2026-08-09", amount: "42" }]);
  });

  test("rejects instead of hanging when asynchronous chunk work fails", async () => {
    const failure = new Error("database unavailable");

    await expect(
      parseCsvChunks("date,amount\n2026-08-09,42", async () => {
        await Promise.resolve();
        throw failure;
      }),
    ).rejects.toBe(failure);
  });

  test("rejects malformed CSV before processing parsed rows", async () => {
    let processCount = 0;

    await expect(
      parseCsvChunks('date,amount\n2026-08-09,"42', async () => {
        processCount += 1;
      }),
    ).rejects.toThrow("CSV parsing failed: MissingQuotes at row 1");

    expect(processCount).toBe(0);
  });
});
