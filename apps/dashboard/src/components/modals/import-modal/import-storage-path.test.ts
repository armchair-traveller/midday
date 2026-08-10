import { describe, expect, test } from "bun:test";
import { buildImportStoragePath } from "./import-storage-path";

describe("buildImportStoragePath", () => {
  test("uses an immutable nonce while retaining the source filename", () => {
    expect(
      buildImportStoragePath("team-id", "Checking (final).csv", "import-id"),
    ).toEqual({
      sourceFileName: "checking-final.csv",
      path: ["team-id", "imports", "import-id-checking-final.csv"],
    });
  });

  test("separates same-named concurrent uploads", () => {
    const first = buildImportStoragePath("team-id", "transactions.csv", "one");
    const second = buildImportStoragePath("team-id", "transactions.csv", "two");

    expect(first.path).not.toEqual(second.path);
    expect(first.sourceFileName).toBe(second.sourceFileName);
  });
});
