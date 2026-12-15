import { describe, expect, it } from "bun:test";
import {
  detectCsvDelimiter,
  normalizeCsvDelimiter,
  parseCsvObjects,
  parseCsvRows,
  serializeCsv,
} from "../utils/csv";

describe("detectCsvDelimiter", () => {
  it("detects comma, semicolon, and tab delimiters cleanly", () => {
    expect(
      detectCsvDelimiter("Date,Description,Amount\n2026-01-01,Coffee,-4.50"),
    ).toBe(",");
    expect(
      detectCsvDelimiter("Date;Description;Amount\n2026-01-01;Coffee;-4,50"),
    ).toBe(";");
    expect(
      detectCsvDelimiter(
        "Date\tDescription\tAmount\n2026-01-01\tCoffee\t-4.50",
      ),
    ).toBe("\t");
  });

  it("ignores delimiters inside quoted fields", () => {
    const csv =
      'Date;Description;Amount\n2026-01-01;"Acme, Inc., LLC";"-1.234,56"\n2026-01-02;"Cafe, Bakery";"-12,50"';
    expect(detectCsvDelimiter(csv)).toBe(";");
  });

  it("handles UTF-8 BOM and embedded newlines inside quoted fields", () => {
    const csv =
      '\uFEFFDate;Notes;Amount\n2026-01-01;"Line 1, with comma\nLine 2";-10,00';
    expect(detectCsvDelimiter(csv)).toBe(";");
  });
});

describe("parseCsvObjects", () => {
  it("parses semicolon CSV with padded headers and trims header keys", () => {
    const csv =
      ' Date ; Description ; Amount \n2026-01-01;"Coffee, Tea";-4,50\n2026-01-02;Lunch;-15,00';
    const records = parseCsvObjects(csv);

    expect(records).toEqual([
      { Date: "2026-01-01", Description: "Coffee, Tea", Amount: "-4,50" },
      { Date: "2026-01-02", Description: "Lunch", Amount: "-15,00" },
    ]);
  });

  it("parses tab-delimited CSV with escaped quotes", () => {
    const csv = 'Date\tDescription\tAmount\n2026-01-01\t"Joe""s Cafe"\t-8.25';
    const records = parseCsvObjects(csv);

    expect(records).toEqual([
      { Date: "2026-01-01", Description: 'Joe"s Cafe', Amount: "-8.25" },
    ]);
  });

  it("preserves quotes inside unquoted fields", () => {
    const rows = parseCsvRows(
      'Date,Description,Amount\n2026-01-01,27" Monitor,-300',
    );
    expect(rows[1]).toEqual(["2026-01-01", '27" Monitor', "-300"]);
  });
});

describe("serializeCsv", () => {
  it("normalizes legacy escaped tab delimiter", () => {
    expect(normalizeCsvDelimiter("\\t")).toBe("\t");
    expect(normalizeCsvDelimiter("\t")).toBe("\t");
    expect(normalizeCsvDelimiter(";")).toBe(";");
    expect(normalizeCsvDelimiter(",")).toBe(",");
    expect(normalizeCsvDelimiter("invalid")).toBe(",");
  });

  it("serializes with semicolon and tab delimiters and quotes cells containing active delimiter", () => {
    const semi = serializeCsv(
      ["Date", "Name", "Amount"],
      [["2026-01-01", "A; B", "-12,50"]],
      ";",
    );
    expect(semi).toBe('Date;Name;Amount\n2026-01-01;"A; B";-12,50');

    const tsv = serializeCsv(
      ["Date", "Name", "Amount"],
      [["2026-01-01", "A\tB", -12.5]],
      "\\t",
    );
    expect(tsv).toBe('Date\tName\tAmount\n2026-01-01\t"A\tB"\t-12.5');
  });
});
