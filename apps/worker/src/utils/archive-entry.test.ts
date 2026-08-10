import { describe, expect, test } from "bun:test";
import {
  createArchiveEntryPath,
  createTransactionAttachmentArchivePath,
  sanitizeArchiveFileName,
} from "./archive-entry";

function containsUnsafeCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return character === "\\" || code <= 31 || (code >= 127 && code <= 159);
  });
}

describe("archive entry names", () => {
  test("neutralizes traversal, absolute paths, and control characters", () => {
    const name = sanitizeArchiveFileName("../../C:\\temp\\evil\u0000.pdf");

    expect(name).not.toContain("/");
    expect(containsUnsafeCharacter(name)).toBe(false);
    expect(name).not.toContain("..");
    expect(name).toEndWith(".pdf");
  });

  test("uses a safe fallback for empty or dot-only names", () => {
    expect(sanitizeArchiveFileName("..", "attachment")).toBe("attachment");
    expect(sanitizeArchiveFileName("\u202e", "invoice.pdf")).toBe(
      "invoice.pdf",
    );
  });

  test("protects Windows reserved names and trailing dots", () => {
    expect(sanitizeArchiveFileName("CON.pdf")).toBe("_CON.pdf");
    expect(sanitizeArchiveFileName("receipt.pdf... ")).toBe("receipt.pdf");
  });

  test("builds a path only from safe segments", () => {
    const path = createArchiveEntryPath(
      ["attachments", "../expense"],
      "../../receipt.pdf",
      "attachment",
    );

    expect(path).toMatch(/^attachments\/[^/]+\/[^/]+$/);
    expect(containsUnsafeCharacter(path)).toBe(false);
    expect(path).not.toContain("..");
    expect(path.split("/")).not.toContain("..");
  });

  test("bounds long names while preserving a short extension", () => {
    const name = sanitizeArchiveFileName(`${"a".repeat(300)}.pdf`);

    expect(Array.from(name)).toHaveLength(180);
    expect(name).toEndWith(".pdf");
  });

  test("keeps batch-local attachment names unique by transaction", () => {
    const first = createTransactionAttachmentArchivePath(
      "expense",
      "transaction-001",
      "receipt-1.pdf",
    );
    const nextBatch = createTransactionAttachmentArchivePath(
      "expense",
      "transaction-101",
      "receipt-1.pdf",
    );

    expect(first).toBe("attachments/expense/transaction-001/receipt-1.pdf");
    expect(nextBatch).toBe("attachments/expense/transaction-101/receipt-1.pdf");
    expect(first).not.toBe(nextBatch);
  });
});
