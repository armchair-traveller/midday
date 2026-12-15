import { deflateRawSync } from "node:zlib";

export type ZipEntry = {
  name: string;
  data: Uint8Array | Buffer;
};

export type XlsxCellValue = string | number | boolean | null | undefined;

export type XlsxSheet = {
  name: string;
  headers: string[];
  rows: Array<Array<XlsxCellValue>>;
};

// Precomputed IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Creates a standard PKZIP archive buffer using Node's built-in `node:zlib` raw deflate.
 * Sets the UTF-8 filename flag (bit 11) for non-ASCII filename compatibility.
 */
export function createZipArchive(
  entries: ZipEntry[],
  timestamp: Date = new Date(),
): Buffer {
  const { dosTime, dosDate } = getDosDateTime(timestamp);
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf-8");
    const rawBuf = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data);
    const checksum = crc32(rawBuf);

    let compressedBuf: Buffer = rawBuf;
    let method = 0; // STORE
    if (rawBuf.length > 0) {
      const deflated = deflateRawSync(rawBuf);
      if (deflated.length < rawBuf.length) {
        compressedBuf = deflated;
        method = 8; // DEFLATE
      }
    }

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, compressedBuf);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attrs
    centralHeader.writeUInt32LE(0, 38); // external file attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + compressedBuf.length;
  }

  const centralDirSize = centralParts.reduce((sum, buf) => sum + buf.length, 0);

  // End of Central Directory record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir disk
  eocd.writeUInt16LE(entries.length, 8); // entries on disk
  eocd.writeUInt16LE(entries.length, 10); // total entries
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16); // central dir offset
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

// Strip illegal XML 1.0 control characters before escaping entities.
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional stripping of invalid XML 1.0 control chars
const INVALID_XML_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

function escapeXml(value: string): string {
  return value
    .replace(INVALID_XML_CHARS_RE, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function sanitizeSheetName(name: string, fallbackIndex: number): string {
  const cleaned = name
    .replace(/[:\\/?*[\]]/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned.length > 0 ? cleaned : `Sheet${fallbackIndex}`;
}

class SharedStringsTable {
  private readonly indexByValue = new Map<string, number>();
  private readonly values: string[] = [];
  private totalReferences = 0;

  add(value: string): number {
    this.totalReferences++;
    const existing = this.indexByValue.get(value);
    if (existing !== undefined) {
      return existing;
    }
    const idx = this.values.length;
    this.indexByValue.set(value, idx);
    this.values.push(value);
    return idx;
  }

  toXml(): string {
    const items = this.values
      .map((raw) => {
        const escaped = escapeXml(raw);
        const needsPreserve =
          raw.startsWith(" ") ||
          raw.endsWith(" ") ||
          raw.includes("\n") ||
          raw.includes("\t");
        const spaceAttr = needsPreserve ? ' xml:space="preserve"' : "";
        return `<si><t${spaceAttr}>${escaped}</t></si>`;
      })
      .join("");

    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.totalReferences}" uniqueCount="${this.values.length}">` +
      items +
      "</sst>"
    );
  }
}

function buildWorksheetXml(
  sheet: XlsxSheet,
  sharedStrings: SharedStringsTable,
): string {
  const columnWidths = sheet.headers.map((header) =>
    Math.min(50, Math.max(10, header.length + 4)),
  );

  const rowXmls: string[] = [];

  // Header row (row 1, style 1 = bold)
  const headerCells = sheet.headers
    .map((header, colIdx) => {
      const ref = `${colIndexToLetter(colIdx)}1`;
      const strIdx = sharedStrings.add(header);
      return `<c r="${ref}" t="s" s="1"><v>${strIdx}</v></c>`;
    })
    .join("");
  rowXmls.push(`<row r="1">${headerCells}</row>`);

  // Data rows (row 2+)
  for (let rowIdx = 0; rowIdx < sheet.rows.length; rowIdx++) {
    const excelRowNum = rowIdx + 2;
    const row = sheet.rows[rowIdx]!;
    const cells: string[] = [];

    for (let colIdx = 0; colIdx < row.length; colIdx++) {
      const value = row[colIdx];
      if (value === null || value === undefined || value === "") {
        continue;
      }

      const ref = `${colIndexToLetter(colIdx)}${excelRowNum}`;

      if (typeof value === "number") {
        if (!Number.isFinite(value)) {
          continue;
        }
        const strLen = String(value).length;
        if (colIdx < columnWidths.length) {
          columnWidths[colIdx] = Math.min(
            50,
            Math.max(columnWidths[colIdx]!, strLen + 3),
          );
        }
        cells.push(`<c r="${ref}"><v>${value}</v></c>`);
      } else if (typeof value === "boolean") {
        cells.push(`<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`);
      } else {
        const strVal = String(value);
        if (colIdx < columnWidths.length) {
          columnWidths[colIdx] = Math.min(
            50,
            Math.max(columnWidths[colIdx]!, strVal.length + 3),
          );
        }
        const strIdx = sharedStrings.add(strVal);
        cells.push(`<c r="${ref}" t="s"><v>${strIdx}</v></c>`);
      }
    }

    rowXmls.push(`<row r="${excelRowNum}">${cells.join("")}</row>`);
  }

  const colsXml =
    columnWidths.length > 0
      ? `<cols>${columnWidths
          .map(
            (width, idx) =>
              `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`,
          )
          .join("")}</cols>`
      : "";

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    colsXml +
    `<sheetData>${rowXmls.join("")}</sheetData>` +
    "</worksheet>"
  );
}

const STYLES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2">' +
  '<font><sz val="11"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
  "</fonts>" +
  '<fills count="2">' +
  '<fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill>' +
  "</fills>" +
  '<borders count="1">' +
  "<border><left/><right/><top/><bottom/><diagonal/></border>" +
  "</borders>" +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="2">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  "</cellXfs>" +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

const ROOT_RELS_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
  "</Relationships>";

/**
 * Generates a spec-compliant OOXML `.xlsx` workbook buffer with zero external dependencies.
 */
export function generateXlsx(sheets: XlsxSheet[]): Buffer {
  const resolvedSheets =
    sheets.length > 0 ? sheets : [{ name: "Sheet1", headers: [], rows: [] }];

  const sharedStrings = new SharedStringsTable();
  const entries: ZipEntry[] = [];

  const sheetOverrides: string[] = [];
  const sheetRefs: string[] = [];
  const workbookRels: string[] = [];

  for (let i = 0; i < resolvedSheets.length; i++) {
    const sheetNum = i + 1;
    const sheet = resolvedSheets[i]!;
    const safeName = escapeXml(sanitizeSheetName(sheet.name, sheetNum));
    const xml = buildWorksheetXml(sheet, sharedStrings);

    entries.push({
      name: `xl/worksheets/sheet${sheetNum}.xml`,
      data: Buffer.from(xml, "utf-8"),
    });

    sheetOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
    sheetRefs.push(
      `<sheet name="${safeName}" sheetId="${sheetNum}" r:id="rId${sheetNum}"/>`,
    );
    workbookRels.push(
      `<Relationship Id="rId${sheetNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`,
    );
  }

  const stylesRelId = resolvedSheets.length + 1;
  const stringsRelId = resolvedSheets.length + 2;

  workbookRels.push(
    `<Relationship Id="rId${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  );
  workbookRels.push(
    `<Relationship Id="rId${stringsRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`,
  );

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
    sheetOverrides.join("") +
    "</Types>";

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets>${sheetRefs.join("")}</sheets>` +
    "</workbook>";

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    workbookRels.join("") +
    "</Relationships>";

  const allEntries: ZipEntry[] = [
    {
      name: "[Content_Types].xml",
      data: Buffer.from(contentTypesXml, "utf-8"),
    },
    { name: "_rels/.rels", data: Buffer.from(ROOT_RELS_XML, "utf-8") },
    { name: "xl/workbook.xml", data: Buffer.from(workbookXml, "utf-8") },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: Buffer.from(workbookRelsXml, "utf-8"),
    },
    { name: "xl/styles.xml", data: Buffer.from(STYLES_XML, "utf-8") },
    {
      name: "xl/sharedStrings.xml",
      data: Buffer.from(sharedStrings.toXml(), "utf-8"),
    },
    ...entries,
  ];

  return createZipArchive(allEntries);
}
