import { describe, expect, test } from "bun:test";
import {
  TextWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
} from "@zip.js/zip.js";
import {
  createArchiveEntryPath,
  createTransactionAttachmentArchivePath,
} from "./archive-entry";
import { createZipBuffer } from "./create-zip-buffer";

describe("createZipBuffer", () => {
  test("creates a readable compressed archive with the requested entries", async () => {
    const zip = await createZipBuffer([
      { name: "transactions.csv", data: Buffer.from("id,amount\n1,42\n") },
      {
        name: "attachments/expense/receipt.bin",
        data: Uint8Array.from([0, 1, 127, 255]),
      },
    ]);

    expect(zip.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));

    const reader = new ZipReader(new Uint8ArrayReader(zip), {
      useWebWorkers: false,
    });
    try {
      const entries = await reader.getEntries();
      expect(entries.map((entry) => entry.filename)).toEqual([
        "transactions.csv",
        "attachments/expense/receipt.bin",
      ]);

      const csvEntry = entries[0];
      const attachmentEntry = entries[1];
      if (!csvEntry || csvEntry.directory) {
        throw new Error("Expected CSV file entry in generated ZIP");
      }
      if (!attachmentEntry || attachmentEntry.directory) {
        throw new Error("Expected file entries in generated ZIP");
      }

      expect(await csvEntry.getData(new TextWriter())).toBe(
        "id,amount\n1,42\n",
      );
      expect(await attachmentEntry.getData(new Uint8ArrayWriter())).toEqual(
        Uint8Array.from([0, 1, 127, 255]),
      );
    } finally {
      await reader.close();
    }
  });

  test("rejects archive generation errors", async () => {
    await expect(
      createZipBuffer([
        { name: "transactions.csv", data: Buffer.from("first") },
        { name: "transactions.csv", data: Buffer.from("duplicate") },
      ]),
    ).rejects.toThrow("File already exists");
  });

  test("supports repeated display names under stable identity paths", async () => {
    const names = [
      createTransactionAttachmentArchivePath(
        "expense",
        "transaction-001",
        "receipt-1.pdf",
      ),
      createTransactionAttachmentArchivePath(
        "expense",
        "transaction-101",
        "receipt-1.pdf",
      ),
      createArchiveEntryPath(
        ["invoices", "invoice-001"],
        "2026-001.pdf",
        "invoice.pdf",
      ),
      createArchiveEntryPath(
        ["invoices", "invoice-002"],
        "2026-001.pdf",
        "invoice.pdf",
      ),
    ];

    const zip = await createZipBuffer(
      names.map((name, index) => ({
        name,
        data: Buffer.from(String(index)),
      })),
    );
    const reader = new ZipReader(new Uint8ArrayReader(zip), {
      useWebWorkers: false,
    });

    try {
      expect(
        (await reader.getEntries()).map((entry) => entry.filename),
      ).toEqual(names);
    } finally {
      await reader.close();
    }
  });
});
