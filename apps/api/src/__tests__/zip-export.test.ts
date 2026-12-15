import { describe, expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import {
  buildTeamExportZipBuffer,
  type TeamExportDataset,
} from "../services/team-export";
import { buildZipArchive, crc32 } from "../utils/zip";

type ParsedZipEntry = {
  name: string;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  content: Buffer;
};

/**
 * Independent PKZIP 2.0 binary verifier: parses End of Central Directory,
 * Central Directory headers, Local File headers, decompresses DEFLATE entries
 * via `node:zlib.inflateRawSync`, and checks every CRC-32 checksum.
 */
function parseAndVerifyZip(zip: Buffer): ParsedZipEntry[] {
  // Locate EOCD at end of archive (22 bytes, comment length 0)
  const eocdOffset = zip.length - 22;
  expect(zip.readUInt32LE(eocdOffset)).toBe(0x06054b50);

  const entryCount = zip.readUInt16LE(eocdOffset + 10);
  const centralDirSize = zip.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = zip.readUInt32LE(eocdOffset + 16);
  expect(centralDirOffset + centralDirSize).toBe(eocdOffset);

  const entries: ParsedZipEntry[] = [];
  let cursor = centralDirOffset;

  for (let i = 0; i < entryCount; i++) {
    expect(zip.readUInt32LE(cursor)).toBe(0x02014b50);
    const method = zip.readUInt16LE(cursor + 10);
    const expectedCrc = zip.readUInt32LE(cursor + 16);
    const compressedSize = zip.readUInt32LE(cursor + 20);
    const uncompressedSize = zip.readUInt32LE(cursor + 24);
    const nameLen = zip.readUInt16LE(cursor + 28);
    const extraLen = zip.readUInt16LE(cursor + 30);
    const commentLen = zip.readUInt16LE(cursor + 32);
    const localHeaderOffset = zip.readUInt32LE(cursor + 42);
    const cdName = zip
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString("utf-8");

    // Verify matching Local File Header
    expect(zip.readUInt32LE(localHeaderOffset)).toBe(0x04034b50);
    expect(zip.readUInt16LE(localHeaderOffset + 8)).toBe(method);
    expect(zip.readUInt32LE(localHeaderOffset + 14)).toBe(expectedCrc);
    expect(zip.readUInt32LE(localHeaderOffset + 18)).toBe(compressedSize);
    expect(zip.readUInt32LE(localHeaderOffset + 22)).toBe(uncompressedSize);
    const localNameLen = zip.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zip.readUInt16LE(localHeaderOffset + 28);
    const localName = zip
      .subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLen)
      .toString("utf-8");
    expect(localName).toBe(cdName);

    const payloadStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const payload = zip.subarray(payloadStart, payloadStart + compressedSize);

    let content: Buffer;
    if (method === 8) {
      content = inflateRawSync(payload);
    } else if (method === 0) {
      content = Buffer.from(payload);
    } else {
      throw new Error(`Unexpected ZIP compression method: ${method}`);
    }

    expect(content.length).toBe(uncompressedSize);
    expect(crc32(content)).toBe(expectedCrc);

    entries.push({
      name: cdName,
      method,
      crc32: expectedCrc,
      compressedSize,
      uncompressedSize,
      content,
    });

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  expect(cursor).toBe(centralDirOffset + centralDirSize);
  return entries;
}

describe("ZIP archive builder", () => {
  test("crc32 matches standard IEEE 802.3 test vector", () => {
    expect(crc32(Buffer.from("123456789", "utf-8"))).toBe(0xcbf43926);
  });

  test("builds valid ZIP with deflated, stored, empty, and UTF-8 entries", () => {
    const repetitiveText =
      "Midday export line item with compressible text.\n".repeat(50);
    const tinyText = "ok";
    const utf8Text = "Café München — ¥10,000 / €500";

    const archive = buildZipArchive([
      { name: "data/large.txt", data: repetitiveText },
      { name: "tiny.txt", data: tinyText },
      { name: "empty.txt", data: "" },
      { name: "utf8-über.txt", data: utf8Text },
    ]);

    const parsed = parseAndVerifyZip(archive);
    expect(parsed.map((e) => e.name)).toEqual([
      "data/large.txt",
      "tiny.txt",
      "empty.txt",
      "utf8-über.txt",
    ]);

    // Repetitive content should use DEFLATE (method 8) and shrink meaningfully
    expect(parsed[0]!.method).toBe(8);
    expect(parsed[0]!.compressedSize).toBeLessThan(parsed[0]!.uncompressedSize);
    expect(parsed[0]!.content.toString("utf-8")).toBe(repetitiveText);

    expect(parsed[1]!.content.toString("utf-8")).toBe(tinyText);
    expect(parsed[2]!.content.toString("utf-8")).toBe("");
    expect(parsed[3]!.content.toString("utf-8")).toBe(utf8Text);
  });

  test("buildTeamExportZipBuffer packages all core team tables as valid JSON and CSV files", () => {
    const dataset: TeamExportDataset = {
      team: {
        id: "team-1",
        name: "Acme Studio",
        email: "ops@acme.test",
        baseCurrency: "USD",
        countryCode: "US",
        fiscalYearStartMonth: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      bankAccounts: [
        {
          id: "ba-1",
          name: "Checking",
          currency: "USD",
          balance: 12500,
          baseBalance: 12500,
          baseCurrency: "USD",
          type: "depository",
          subtype: "checking",
          manual: true,
          enabled: true,
          createdAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      transactions: [
        {
          id: "tx-1",
          date: "2026-12-01",
          name: "Hosting, Cloud",
          description: 'Monthly "pro" server',
          amount: -99.5,
          currency: "USD",
          baseAmount: -99.5,
          baseCurrency: "USD",
          categorySlug: "software",
          bankAccountId: "ba-1",
          status: "posted",
          method: "card_purchase",
          internal: false,
          manual: false,
          recurring: true,
          frequency: "monthly",
          counterpartyName: "Vercel",
          merchantName: "Vercel",
          taxAmount: 0,
          taxRate: 0,
          taxType: null,
          note: null,
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ],
      invoices: [],
      customers: [
        {
          id: "cust-1",
          name: "Globex Corp",
          email: "billing@globex.test",
          billingEmail: null,
          phone: null,
          website: "https://globex.test",
          contact: "Hank",
          addressLine1: null,
          addressLine2: null,
          city: null,
          state: null,
          zip: null,
          country: "United States",
          countryCode: "US",
          vatNumber: null,
          note: null,
          createdAt: "2026-02-01T00:00:00.000Z",
        },
      ],
      trackerProjects: [],
      trackerEntries: [],
      transactionCategories: [],
      tags: [
        { id: "tag-1", name: "Q4", createdAt: "2026-03-01T00:00:00.000Z" },
      ],
      documents: [],
      inbox: [],
    };

    const zip = buildTeamExportZipBuffer(
      dataset,
      new Date("2026-12-15T12:00:00.000Z"),
    );
    const entries = parseAndVerifyZip(zip);
    const byName = new Map(
      entries.map((e) => [e.name, e.content.toString("utf-8")]),
    );

    expect(byName.has("manifest.json")).toBe(true);
    expect(byName.has("team.json")).toBe(true);
    expect(byName.has("transactions.json")).toBe(true);
    expect(byName.has("transactions.csv")).toBe(true);
    expect(byName.has("invoices.json")).toBe(true);
    expect(byName.has("customers.csv")).toBe(true);
    expect(byName.has("tracker-projects.json")).toBe(true);
    expect(byName.has("tracker-entries.json")).toBe(true);
    expect(byName.has("transaction-categories.json")).toBe(true);
    expect(byName.has("tags.json")).toBe(true);
    expect(byName.has("documents.json")).toBe(true);
    expect(byName.has("inbox.json")).toBe(true);

    const manifest = JSON.parse(byName.get("manifest.json")!);
    expect(manifest.totalItems).toBe(4);
    expect(manifest.counts.transactions).toBe(1);
    expect(manifest.counts.customers).toBe(1);
    expect(manifest.counts.bankAccounts).toBe(1);
    expect(manifest.counts.tags).toBe(1);

    // Verify RFC-4180 CSV escaping for commas & quotes in transaction data
    const txCsv = byName.get("transactions.csv")!;
    expect(txCsv).toContain('"Hosting, Cloud"');
    expect(txCsv).toContain('"Monthly ""pro"" server"');
  });
});
