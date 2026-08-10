import { describe, expect, test } from "bun:test";
import { validateStoragePath } from "./storage-path";

describe("validateStoragePath", () => {
  const teamId = "00000000-0000-4000-8000-000000000001";

  test("accepts a canonical team-scoped path", () => {
    expect(
      validateStoragePath([teamId, "inbox", "receipt.pdf"], teamId),
    ).toEqual([teamId, "inbox", "receipt.pdf"]);
  });

  test("accepts literal percent signs and unambiguous encodings", () => {
    expect(
      validateStoragePath([teamId, "inbox", "Q3 100%.pdf"], teamId),
    ).toEqual([teamId, "inbox", "Q3 100%.pdf"]);
    expect(
      validateStoragePath([teamId, "inbox", "receipt%20one.pdf"], teamId),
    ).toEqual([teamId, "inbox", "receipt%20one.pdf"]);
    expect(
      validateStoragePath([teamId, "inbox", "version%2efile.pdf"], teamId),
    ).toEqual([teamId, "inbox", "version%2efile.pdf"]);
  });

  test("rejects ambiguous or unsafe percent encodings", () => {
    for (const unsafeSegment of [
      "%252e%252e",
      "%2e",
      ".%2E",
      "%2e.",
      "%2E%2e",
      "encoded%2fslash.pdf",
      "encoded%5Cbackslash.pdf",
      "encoded%00control.pdf",
      "encoded%1fcontrol.pdf",
      "encoded%7Fcontrol.pdf",
      "encoded%C2%85control.pdf",
    ]) {
      expect(() =>
        validateStoragePath([teamId, "inbox", unsafeSegment], teamId),
      ).toThrow("unsafe segment");
    }
  });

  test("rejects literal C0, DEL, and C1 control characters", () => {
    for (const unsafeSegment of [
      "bad\nname",
      "bad\u007fname",
      "bad\u0085name",
    ]) {
      expect(() =>
        validateStoragePath([teamId, "inbox", unsafeSegment], teamId),
      ).toThrow("control segment");
    }
  });

  test("measures segment limits in UTF-8 bytes", () => {
    expect(validateStoragePath([teamId, "é".repeat(512)], teamId)).toHaveLength(
      2,
    );
    expect(() =>
      validateStoragePath([teamId, "é".repeat(513)], teamId),
    ).toThrow("segment is too long");
  });

  test("enforces the 4096-byte complete object-name limit", () => {
    const exactly4096Bytes = [
      teamId,
      "a".repeat(1014),
      "b".repeat(1014),
      "c".repeat(1014),
      "d".repeat(1014),
    ];

    expect(validateStoragePath(exactly4096Bytes, teamId)).toEqual(
      exactly4096Bytes,
    );
    expect(() =>
      validateStoragePath(
        [...exactly4096Bytes.slice(0, -1), "d".repeat(1015)],
        teamId,
      ),
    ).toThrow("Storage path is too long");
  });
});
