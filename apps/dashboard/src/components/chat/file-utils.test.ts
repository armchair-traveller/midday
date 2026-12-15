import { describe, expect, test } from "bun:test";
import { MAX_CHAT_ATTACHMENT_SIZE, validateChatFiles } from "./file-utils";

function makeFile(name: string, type: string, size: number): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe("chat file-utils: validateChatFiles", () => {
  test("accepts supported image and PDF files within the 3 MB cap", () => {
    const png = makeFile("receipt.png", "image/png", 1024);
    const pdf = makeFile("invoice.pdf", "application/pdf", 2048);

    const result = validateChatFiles([png, pdf]);

    expect(result.accepted).toEqual([png, pdf]);
    expect(result.errors).toEqual([]);
  });

  test("rejects unsupported MIME types and empty files", () => {
    const svg = makeFile("icon.svg", "image/svg+xml", 256);
    const empty = makeFile("empty.pdf", "application/pdf", 0);

    const result = validateChatFiles([svg, empty]);

    expect(result.accepted).toEqual([]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toContain("not a supported format");
    expect(result.errors[1]).toContain("empty");
  });

  test("enforces 3 MB single-file and cumulative message caps", () => {
    const existing = makeFile("first.pdf", "application/pdf", 2 * 1024 * 1024);
    const oversized = makeFile(
      "huge.png",
      "image/png",
      MAX_CHAT_ATTACHMENT_SIZE + 1,
    );
    const pushesOverTotal = makeFile(
      "second.pdf",
      "application/pdf",
      1.5 * 1024 * 1024,
    );
    const fitsRemaining = makeFile("small.webp", "image/webp", 512 * 1024);

    const result = validateChatFiles(
      [oversized, pushesOverTotal, fitsRemaining],
      [existing],
    );

    expect(result.accepted).toEqual([fitsRemaining]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toContain("3 MB per-file");
    expect(result.errors[1]).toContain("3 MB total");
  });
});
