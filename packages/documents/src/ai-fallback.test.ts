import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DocumentClassifier } from "./classifier/classifier";
import { Embed } from "./embed/embed";
import { loadDocument } from "./loaders/loader";
import { InvoiceProcessor } from "./processors/invoice/invoice-processor";
import { ReceiptProcessor } from "./processors/receipt/receipt-processor";
import { lookupDomainByCompanyName } from "./utils/domain-lookup";

const AI_ENV_KEYS = [
  "AI_PROVIDER",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "OPENAI_API_KEY",
  "AI_MODEL",
  "AI_FAST_MODEL",
  "AI_EMBEDDING_MODEL",
  "AI_EMBEDDING_DIMENSIONS",
] as const;

describe("@midday/documents graceful no-AI-key degradation", () => {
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

  test("Embed.embed and Embed.embedMany return null without throwing", async () => {
    const embed = new Embed();
    expect(await embed.embed("invoice")).toBeNull();
    expect(await embed.embedMany(["invoice", "receipt"])).toBeNull();
  });

  test("DocumentClassifier returns null for documents and images without throwing", async () => {
    const classifier = new DocumentClassifier();
    expect(
      await classifier.classifyDocument({ content: "Invoice #123 from Acme" }),
    ).toBeNull();
    expect(
      await classifier.classifyImage({ content: new ArrayBuffer(8) }),
    ).toBeNull();
  });

  test("lookupDomainByCompanyName returns null without throwing", async () => {
    expect(await lookupDomainByCompanyName("Acme Corp")).toBeNull();
  });

  test("loadDocument falls back to unpdf for PDFs without throwing when AI is unconfigured", async () => {
    const invalidPdfBlob = new Blob(["not a real pdf"], {
      type: "application/pdf",
    });
    const result = await loadDocument({
      content: invalidPdfBlob,
      metadata: { mimetype: "application/pdf" },
    });
    expect(result).toBeNull();
  });

  test("InvoiceProcessor and ReceiptProcessor return safe fallback results without throwing", async () => {
    const invoiceProcessor = new InvoiceProcessor();
    const invoiceResult = await invoiceProcessor.extract(
      "https://invalid.example.test/nonexistent.pdf",
    );
    expect(invoiceResult.data.document_type).toBe("invoice");
    expect(invoiceResult.data.total_amount).toBeNull();
    expect(invoiceResult.qualityScore.score).toBe(0);
    expect(invoiceResult.qualityScore.issues).toContain(
      "AI extraction skipped: no AI provider configured",
    );

    const receiptProcessor = new ReceiptProcessor();
    const receiptResult = await receiptProcessor.extract(
      "https://invalid.example.test/nonexistent.jpg",
    );
    expect(receiptResult.data.document_type).toBe("receipt");
    expect(receiptResult.data.total_amount).toBeNull();
    expect(receiptResult.qualityScore.score).toBe(0);
    expect(receiptResult.qualityScore.issues).toContain(
      "AI extraction skipped: no AI provider configured",
    );
  });
});
