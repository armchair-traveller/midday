import { describe, expect, test } from "bun:test";
import { readLines } from "./utils";

describe("readLines", () => {
  test.each([
    "date,description,amount\n2026-08-01,Coffee,-4.50",
    "date,description,amount\n2026-08-01,Coffee,-4.50\n2026-08-02,Invoice,125.00",
  ])("returns every row from a short CSV without a trailing newline", async (csv) => {
    const file = new File([csv], "transactions.csv", { type: "text/csv" });

    expect(await readLines(file)).toBe(csv);
  });

  test("still bounds the decoded result to the requested line count", async () => {
    const file = new File(["header\nrow-1\nrow-2"], "transactions.csv", {
      type: "text/csv",
    });

    expect(await readLines(file, 2)).toBe("header\nrow-1");
  });
});
