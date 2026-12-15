import { describe, expect, it } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { createZipArchive, generateXlsx } from "../utils/xlsx";

/**
 * Minimal PKZIP reader for verifying generated ZIP and XLSX archives in tests.
 */
function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  // Verify EOCD signature at end of buffer
  const eocdOffset = buffer.length - 22;
  expect(buffer.readUInt32LE(eocdOffset)).toBe(0x06054b50);

  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  const files = new Map<string, Buffer>();
  let cursor = centralDirOffset;

  for (let i = 0; i < entryCount; i++) {
    expect(buffer.readUInt32LE(cursor)).toBe(0x02014b50);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const name = buffer
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString("utf-8");
    cursor += 46 + nameLen + extraLen + commentLen;

    // Verify local header
    expect(buffer.readUInt32LE(localHeaderOffset)).toBe(0x04034b50);
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawCompressed = buffer.subarray(
      dataStart,
      dataStart + compressedSize,
    );

    const content =
      method === 8 ? inflateRawSync(rawCompressed) : Buffer.from(rawCompressed);
    expect(content.length).toBe(uncompressedSize);
    files.set(name, content);
  }

  return files;
}

describe("createZipArchive", () => {
  it("creates a valid PKZIP archive that round-trips UTF-8 files accurately", () => {
    const archive = createZipArchive([
      {
        name: "transactions.csv",
        data: Buffer.from("Date,Name\n2026-01-01,Café\n", "utf-8"),
      },
      { name: "empty.txt", data: Buffer.alloc(0) },
      {
        name: "nested/notes-€100.txt",
        data: Buffer.from("Repeated ".repeat(100), "utf-8"),
      },
    ]);

    const entries = readZipEntries(archive);
    expect(entries.size).toBe(3);
    expect(entries.get("transactions.csv")?.toString("utf-8")).toBe(
      "Date,Name\n2026-01-01,Café\n",
    );
    expect(entries.get("empty.txt")?.length).toBe(0);
    expect(entries.get("nested/notes-€100.txt")?.toString("utf-8")).toBe(
      "Repeated ".repeat(100),
    );
  });
});

describe("generateXlsx", () => {
  it("generates a spec-compliant OOXML workbook with shared strings, numbers, booleans, and XML escaping", () => {
    const xlsxBuffer = generateXlsx([
      {
        name: "Transactions",
        headers: ["Date", "Name", "Amount", "Active"],
        rows: [
          ["2026-01-15", 'Coffee & Tea <Shop> "Main"\x00', -12.5, true],
          ["2026-01-16", null, 1000, false],
        ],
      },
    ]);

    // Starts with PKZIP local file header magic "PK\x03\x04"
    expect(xlsxBuffer.subarray(0, 4).toString("hex")).toBe("504b0304");

    const entries = readZipEntries(xlsxBuffer);
    expect(entries.has("[Content_Types].xml")).toBe(true);
    expect(entries.has("_rels/.rels")).toBe(true);
    expect(entries.has("xl/workbook.xml")).toBe(true);
    expect(entries.has("xl/_rels/workbook.xml.rels")).toBe(true);
    expect(entries.has("xl/styles.xml")).toBe(true);
    expect(entries.has("xl/sharedStrings.xml")).toBe(true);
    expect(entries.has("xl/worksheets/sheet1.xml")).toBe(true);

    const workbookXml = entries.get("xl/workbook.xml")!.toString("utf-8");
    expect(workbookXml).toContain('name="Transactions"');

    const sharedStringsXml = entries
      .get("xl/sharedStrings.xml")!
      .toString("utf-8");
    expect(sharedStringsXml).toContain(
      "Coffee &amp; Tea &lt;Shop&gt; &quot;Main&quot;",
    );
    expect(sharedStringsXml).not.toContain("\x00");

    const sheetXml = entries.get("xl/worksheets/sheet1.xml")!.toString("utf-8");
    // Bold header cells (style s="1")
    expect(sheetXml).toContain('<c r="A1" t="s" s="1">');
    // Numeric cell
    expect(sheetXml).toContain('<c r="C2"><v>-12.5</v></c>');
    expect(sheetXml).toContain('<c r="C3"><v>1000</v></c>');
    // Boolean cells
    expect(sheetXml).toContain('<c r="D2" t="b"><v>1</v></c>');
    expect(sheetXml).toContain('<c r="D3" t="b"><v>0</v></c>');
  });

  it("handles wide tables (>26 columns) with AA+ Excel column letters", () => {
    const headers = Array.from({ length: 28 }, (_, i) => `Col${i + 1}`);
    const row = Array.from({ length: 28 }, (_, i) => i + 1);
    const xlsxBuffer = generateXlsx([
      { name: "Wide:Sheet/Name*?", headers, rows: [row] },
    ]);

    const entries = readZipEntries(xlsxBuffer);
    const sheetXml = entries.get("xl/worksheets/sheet1.xml")!.toString("utf-8");
    expect(sheetXml).toContain('r="AA1"');
    expect(sheetXml).toContain('r="AB2"');
  });
});
