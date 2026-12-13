import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import OfficeParser from "officeparser";
import { loadDocument } from "./loader";

const AI_ENV_KEYS = [
  "AI_PROVIDER",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "OPENAI_API_KEY",
] as const;

function toBlob(bytes: Uint8Array, type?: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], type ? { type } : undefined);
}

/**
 * Builds a minimal valid single-page PDF-1.4 containing the given ASCII text.
 */
function createMinimalPdf(text: string): Uint8Array {
  const escaped = text.replace(/([\\()])/g, "\\$1");
  const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`;

  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}endstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return new TextEncoder().encode(pdf);
}

describe("loadDocument", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of AI_ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of AI_ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  test("extracts text/plain natively without LangChain", async () => {
    const content = new Blob(["Hello   Midday   Workspace"], {
      type: "text/plain",
    });

    const result = await loadDocument({
      content,
      metadata: { mimetype: "text/plain" },
    });

    expect(result).toBe("Hello Midday Workspace");
  });

  test("extracts text/markdown natively", async () => {
    const content = new Blob(["# Invoice Summary  Total: $420.00"], {
      type: "text/markdown",
    });

    const result = await loadDocument({
      content,
      metadata: { mimetype: "text/markdown" },
    });

    expect(result).toBe("# Invoice Summary Total: $420.00");
  });

  test("extracts text/csv natively", async () => {
    const content = new Blob(
      ["date,description,amount 2026-01-01,Hosting,49"],
      {
        type: "text/csv",
      },
    );

    const result = await loadDocument({
      content,
      metadata: { mimetype: "text/csv" },
    });

    expect(result).toBe("date,description,amount 2026-01-01,Hosting,49");
  });

  test("extracts application/rtf natively", async () => {
    const rtf = "{\\rtf1\\ansi Hello RTF Receipt}";
    const content = new Blob([rtf], { type: "application/rtf" });

    const result = await loadDocument({
      content,
      metadata: { mimetype: "application/rtf" },
    });

    expect(result).toBe("Hello RTF Receipt");
  });

  test("extracts text from a valid PDF via unpdf v3 fallback when AI is unconfigured", async () => {
    const pdfBytes = createMinimalPdf("Invoice INV-2026-001 Total 1250 USD");
    const content = toBlob(pdfBytes, "application/pdf");

    const result = await loadDocument({
      content,
      metadata: { mimetype: "application/pdf" },
    });

    expect(result).toContain("Invoice INV-2026-001 Total 1250 USD");
  });

  test("returns null for invalid PDF bytes via unpdf v3 fallback", async () => {
    const content = new Blob(["not-a-valid-pdf"], { type: "application/pdf" });

    const result = await loadDocument({
      content,
      metadata: { mimetype: "application/pdf" },
    });

    expect(result).toBeNull();
  });

  test("extracts DOCX and PPTX via officeparser v8 without LangChain or mammoth", async () => {
    const seedAst = await OfficeParser.parseOffice(
      Buffer.from("# Quarterly Report\n\nRevenue 9800 EUR\n"),
      { fileType: "md" },
    );

    const docxBuffer = (await seedAst.to("docx")).value;
    const docxResult = await loadDocument({
      content: toBlob(docxBuffer),
      metadata: {
        mimetype:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
    });
    expect(docxResult).toContain("Quarterly Report");
    expect(docxResult).toContain("Revenue 9800 EUR");

    const pptxBuffer = (await seedAst.to("pptx")).value;
    const pptxResult = await loadDocument({
      content: toBlob(pptxBuffer),
      metadata: {
        mimetype:
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      },
    });
    expect(pptxResult).toContain("Quarterly Report");
    expect(pptxResult).toContain("Revenue 9800 EUR");
  });

  test("throws for unsupported MIME types", async () => {
    const content = new Blob(["binary"], { type: "application/octet-stream" });

    await expect(
      loadDocument({
        content,
        metadata: { mimetype: "application/octet-stream" },
      }),
    ).rejects.toThrow("Unsupported file type: application/octet-stream");
  });
});
