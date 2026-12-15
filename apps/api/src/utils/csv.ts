/**
 * Lightweight RFC-4180 CSV parser and serializer with zero external dependencies.
 * Handles quoted values, escaped double-quotes (""), auto-detected delimiters (`,`, `;`, `\t`),
 * and embedded newlines.
 */

export type CsvDelimiter = "," | ";" | "\t";

const CANDIDATE_DELIMITERS: readonly CsvDelimiter[] = [",", ";", "\t"];

function stripBom(input: string): string {
  return input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
}

function parseCsvRowsWithDelimiter(
  input: string,
  delimiter: string,
  maxRows?: number,
): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const text = stripBom(input);

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.trim().length === 0) {
      field = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") {
        i++;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push(row);
        if (maxRows !== undefined && rows.length >= maxRows) {
          return rows;
        }
      }
      row = [];
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push(row);
        if (maxRows !== undefined && rows.length >= maxRows) {
          return rows;
        }
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Auto-detects the CSV delimiter among `,`, `;`, and `\t` by parsing up to the
 * first 10 logical rows (respecting quoted fields) and selecting the delimiter
 * that yields multiple columns with the highest row-to-row column consistency.
 */
export function detectCsvDelimiter(input: string): CsvDelimiter {
  const text = stripBom(input);
  if (!text.trim()) {
    return ",";
  }

  let bestDelimiter: CsvDelimiter = ",";
  let bestConsistency = -1;
  let bestHeaderCols = 1;

  for (const candidate of CANDIDATE_DELIMITERS) {
    const sampleRows = parseCsvRowsWithDelimiter(text, candidate, 10);
    if (sampleRows.length === 0) {
      continue;
    }

    const headerCols = sampleRows[0]!.length;
    if (headerCols <= 1) {
      continue;
    }

    const dataRows = sampleRows.slice(1);
    const consistency =
      dataRows.length === 0
        ? 1
        : dataRows.filter((row) => row.length === headerCols).length /
          dataRows.length;

    if (
      consistency > bestConsistency ||
      (consistency === bestConsistency && headerCols > bestHeaderCols)
    ) {
      bestDelimiter = candidate;
      bestConsistency = consistency;
      bestHeaderCols = headerCols;
    }
  }

  return bestDelimiter;
}

export function normalizeCsvDelimiter(delimiter?: string | null): CsvDelimiter {
  if (delimiter === ";" || delimiter === "\t" || delimiter === ",") {
    return delimiter;
  }
  // Handle legacy escaped "\\t" string from older saved exportSettings
  if (delimiter === "\\t") {
    return "\t";
  }
  return ",";
}

export function parseCsvRows(input: string, delimiter?: string): string[][] {
  const resolvedDelimiter = delimiter ?? detectCsvDelimiter(input);
  return parseCsvRowsWithDelimiter(input, resolvedDelimiter);
}

export function parseCsvObjects(
  input: string,
  delimiter?: string,
): Record<string, string>[] {
  const rows = parseCsvRows(input, delimiter);
  if (rows.length < 2) {
    return [];
  }

  const headers = rows[0]!.map((header) => header.trim());
  const records: Record<string, string>[] = [];

  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i]!;
    const record: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j];
      if (key) {
        record[key] = cells[j] ?? "";
      }
    }
    records.push(record);
  }

  return records;
}

function escapeCsvCell(value: unknown, delimiter: string): string {
  if (value === null || value === undefined) {
    return "";
  }
  const str = String(value);
  if (
    str.includes(delimiter) ||
    str.includes('"') ||
    str.includes("\r") ||
    str.includes("\n")
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeCsv(
  headers: string[],
  rows: Array<Array<unknown>>,
  delimiter: CsvDelimiter | string = ",",
): string {
  const resolvedDelimiter = normalizeCsvDelimiter(delimiter);
  const lines = [
    headers
      .map((h) => escapeCsvCell(h, resolvedDelimiter))
      .join(resolvedDelimiter),
  ];
  for (const row of rows) {
    lines.push(
      row
        .map((cell) => escapeCsvCell(cell, resolvedDelimiter))
        .join(resolvedDelimiter),
    );
  }
  return lines.join("\n");
}
