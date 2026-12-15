import { createAdminClient } from "@api/services/supabase";
import { generateStructuredObject, isAIConfigured } from "@midday/ai";
import type { Database } from "@midday/db/client";
import {
  createMatchSuggestion,
  getInboxByFilePath,
  getInboxById,
  matchTransaction,
  updateDocumentByFileName,
  updateInboxStatus,
  updateInboxWithProcessedData,
} from "@midday/db/queries";
import {
  transactionAttachments,
  transactionMatchSuggestions,
  transactions,
} from "@midday/db/schema";
import { loadDocument } from "@midday/documents/loader";
import {
  getContentSample,
  removeProtocolFromDomain,
} from "@midday/documents/utils";
import { createLoggerWithContext } from "@midday/logger";
import { and, desc, eq, inArray, notExists, sql } from "drizzle-orm";
import { z } from "zod";

const logger = createLoggerWithContext("services:inbox-processing");

const EXTRACTION_TIMEOUT_MS = 30_000;
const DEFAULT_CONCURRENCY = 3;
const EXPENSE_DATE_WINDOW_DAYS = 14;
const INVOICE_PAST_WINDOW_DAYS = 14;
const INVOICE_FUTURE_WINDOW_DAYS = 90;
const FALLBACK_LOOKBACK_DAYS = 180;

export const SUGGESTION_CONFIDENCE_THRESHOLD = 0.62;
export const HIGH_CONFIDENCE_THRESHOLD = 0.78;
export const AUTO_MATCH_CONFIDENCE_THRESHOLD = 0.95;

const TAX_TYPES = [
  "vat",
  "sales_tax",
  "gst",
  "withholding_tax",
  "service_tax",
  "excise_tax",
  "reverse_charge",
  "custom_tax",
] as const;

export type TaxType = (typeof TAX_TYPES)[number];

export const receiptExtractionSchema = z.object({
  displayName: z
    .string()
    .nullable()
    .describe(
      "Clean merchant, store, or vendor name (e.g. 'Stripe', 'Starbucks', 'Acme Corp'). Null if unreadable.",
    ),
  amount: z
    .number()
    .nullable()
    .describe(
      "Total amount paid or due including tax, as a positive decimal number. Null if unreadable.",
    ),
  currency: z
    .string()
    .nullable()
    .describe(
      "Three-letter ISO 4217 currency code (e.g. USD, EUR, GBP, SEK). Null if unreadable.",
    ),
  date: z
    .string()
    .nullable()
    .describe(
      "Primary receipt or invoice date in ISO 8601 format (YYYY-MM-DD). Null if unreadable.",
    ),
  type: z
    .enum(["invoice", "expense"])
    .nullable()
    .describe(
      "'invoice' for a bill/invoice requesting payment or SaaS invoice; 'expense' for a store/card receipt or purchase proof.",
    ),
  taxAmount: z
    .number()
    .nullable()
    .describe("Tax amount included in or added to the total, if shown."),
  taxRate: z
    .number()
    .nullable()
    .describe(
      "Tax rate as a percentage number (e.g. 20 for 20%, 8.25 for 8.25%).",
    ),
  taxType: z
    .enum(TAX_TYPES)
    .nullable()
    .describe(
      "Type of tax applied: vat, sales_tax, gst, withholding_tax, service_tax, excise_tax, reverse_charge, or custom_tax.",
    ),
  website: z
    .string()
    .nullable()
    .describe(
      "Vendor root domain (e.g. 'stripe.com', not 'https://www.stripe.com/billing'). Infer from email domain if printed.",
    ),
  description: z
    .string()
    .nullable()
    .describe("Concise one-sentence summary of what was purchased or billed."),
  invoiceNumber: z
    .string()
    .nullable()
    .describe("Invoice or receipt reference number, if shown."),
  title: z
    .string()
    .nullable()
    .describe(
      "Descriptive Vault document title (e.g. 'Receipt from Starbucks - 2026-03-14' or 'Invoice INV-1024 from Acme Corp').",
    ),
  language: z
    .string()
    .nullable()
    .describe(
      "Document language as a PostgreSQL text search config name (e.g. 'english', 'german', 'french', 'swedish').",
    ),
});

export type ExtractedReceiptData = z.infer<typeof receiptExtractionSchema>;

const EXTRACTION_INSTRUCTIONS = `You are a financial document extraction assistant.
Extract accurate structured metadata from receipts, bills, and invoices.
Rules:
- Return total amount as a positive number (including tax).
- Return dates strictly as YYYY-MM-DD (ISO 8601). Never invent a date if none is visible.
- Return currency strictly as a 3-letter ISO 4217 uppercase code (e.g. USD, EUR, GBP).
- Classify type as "invoice" for bills/invoices or "expense" for purchase receipts.
- Extract taxAmount, taxRate (percentage like 20 for 20%), and taxType whenever visible.
- Extract vendor root domain (e.g. "acme.com") for website if shown on the document or vendor email.
- Never fabricate values: return null for any field not supported by the document.`;

const COMPANY_SUFFIXES = new Set([
  "inc",
  "llc",
  "ltd",
  "ab",
  "gmbh",
  "pty",
  "co",
  "corp",
  "sa",
  "srl",
  "as",
  "oy",
  "oyj",
  "ag",
  "bv",
  "nv",
  "se",
  "plc",
  "pbc",
  "sarl",
  "ou",
  "ug",
  "kg",
  "mbh",
  "lda",
  "limited",
  "incorporated",
  "corporation",
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_CURRENCY_RE = /^[A-Z]{3}$/;

export function isValidIsoDate(
  value: string | null | undefined,
): value is string {
  if (!value || !ISO_DATE_RE.test(value)) {
    return false;
  }

  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

export function normalizeExtractedReceiptData(
  raw: Partial<ExtractedReceiptData> | null | undefined,
  fallbackFileName?: string | null,
): ExtractedReceiptData | null {
  if (!raw) {
    return null;
  }

  const displayName = raw.displayName?.trim().slice(0, 200) || null;
  const amount =
    typeof raw.amount === "number" &&
    Number.isFinite(raw.amount) &&
    Math.abs(raw.amount) > 0
      ? roundTwoDecimals(Math.abs(raw.amount))
      : null;

  const rawCurrency = raw.currency?.trim().toUpperCase() ?? null;
  const currency =
    rawCurrency && ISO_CURRENCY_RE.test(rawCurrency) ? rawCurrency : null;

  const rawDate = raw.date?.trim().slice(0, 10) ?? null;
  const date = isValidIsoDate(rawDate) ? rawDate : null;

  const type =
    raw.type === "invoice" || raw.type === "expense" ? raw.type : null;

  const taxAmount =
    typeof raw.taxAmount === "number" &&
    Number.isFinite(raw.taxAmount) &&
    raw.taxAmount >= 0
      ? roundTwoDecimals(raw.taxAmount)
      : null;

  let taxRate =
    typeof raw.taxRate === "number" &&
    Number.isFinite(raw.taxRate) &&
    raw.taxRate > 0 &&
    raw.taxRate <= 100
      ? roundTwoDecimals(raw.taxRate)
      : null;

  // Derive tax rate when total + taxAmount are present but rate wasn't printed
  if (
    taxRate === null &&
    taxAmount !== null &&
    taxAmount > 0 &&
    amount !== null &&
    amount > taxAmount
  ) {
    const subtotal = amount - taxAmount;
    const derived = roundTwoDecimals((taxAmount / subtotal) * 100);
    if (derived > 0 && derived <= 50) {
      taxRate = derived;
    }
  }

  const taxType =
    raw.taxType && TAX_TYPES.includes(raw.taxType) ? raw.taxType : null;

  const website = removeProtocolFromDomain(raw.website ?? null);
  const description = raw.description?.trim().slice(0, 500) || null;
  const invoiceNumber = raw.invoiceNumber?.trim().slice(0, 100) || null;
  const language = raw.language?.trim().toLowerCase().slice(0, 40) || null;

  const title =
    raw.title?.trim().slice(0, 200) ||
    (displayName
      ? `${displayName}${date ? ` - ${date}` : ""}`
      : fallbackFileName?.trim() || null);

  return {
    displayName,
    amount,
    currency,
    date,
    type,
    taxAmount,
    taxRate,
    taxType,
    website,
    description,
    invoiceNumber,
    title,
    language,
  };
}

function isPdfMimeType(mimetype: string, fileName?: string | null): boolean {
  const normalized = mimetype.toLowerCase();
  if (normalized === "application/pdf" || normalized === "application/x-pdf") {
    return true;
  }

  return (
    normalized === "application/octet-stream" &&
    Boolean(fileName?.toLowerCase().endsWith(".pdf"))
  );
}

function normalizeImageMimeType(mimetype: string): string {
  const normalized = mimetype.toLowerCase();
  if (normalized === "image/jpg") {
    return "image/jpeg";
  }
  return normalized;
}

export async function extractReceiptOrInvoiceData({
  fileData,
  mimetype,
  fileName,
}: {
  fileData: Blob;
  mimetype: string;
  fileName?: string | null;
}): Promise<{
  extracted: ExtractedReceiptData | null;
  extractedText: string | null;
}> {
  if (!isAIConfigured()) {
    return { extracted: null, extractedText: null };
  }

  const normalizedMime = mimetype.toLowerCase();
  let extractedText: string | null = null;

  // 1. Native PDF multimodal pass with local text-extraction fallback
  if (isPdfMimeType(normalizedMime, fileName)) {
    const arrayBuffer = await fileData.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    try {
      const { output } = await generateStructuredObject({
        tier: "fast",
        schema: receiptExtractionSchema,
        schemaName: "receipt_or_invoice_extraction",
        temperature: 0.1,
        abortSignal: AbortSignal.timeout(EXTRACTION_TIMEOUT_MS),
        instructions: EXTRACTION_INSTRUCTIONS,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Extract the structured receipt or invoice fields from this PDF document.",
              },
              {
                type: "file",
                data: bytes,
                mediaType: "application/pdf",
              },
            ],
          },
        ],
      });

      return {
        extracted: normalizeExtractedReceiptData(output, fileName),
        extractedText: null,
      };
    } catch (pdfError) {
      logger.warn(
        "Direct multimodal PDF extraction failed; falling back to text extraction",
        {
          fileName,
          error:
            pdfError instanceof Error ? pdfError.message : String(pdfError),
        },
      );
    }

    try {
      extractedText = await loadDocument({
        content: fileData,
        metadata: { mimetype: "application/pdf" },
      });
    } catch (textError) {
      logger.warn("PDF text extraction fallback failed", {
        fileName,
        error:
          textError instanceof Error ? textError.message : String(textError),
      });
      return { extracted: null, extractedText: null };
    }

    if (!extractedText) {
      return { extracted: null, extractedText: null };
    }

    try {
      const { output } = await generateStructuredObject({
        tier: "fast",
        schema: receiptExtractionSchema,
        schemaName: "receipt_or_invoice_extraction",
        temperature: 0.1,
        abortSignal: AbortSignal.timeout(EXTRACTION_TIMEOUT_MS),
        instructions: EXTRACTION_INSTRUCTIONS,
        prompt: `Extract structured receipt or invoice fields from the following document text:\n\n${getContentSample(extractedText, 2000)}`,
      });

      return {
        extracted: normalizeExtractedReceiptData(output, fileName),
        extractedText,
      };
    } catch (error) {
      logger.warn("Structured extraction from PDF text failed", {
        fileName,
        error: error instanceof Error ? error.message : String(error),
      });
      return { extracted: null, extractedText };
    }
  }

  // 2. Native image multimodal pass (JPEG, PNG, WebP, GIF, HEIC/HEIF, AVIF)
  if (normalizedMime.startsWith("image/")) {
    const mediaType = normalizeImageMimeType(normalizedMime);
    const bytes = new Uint8Array(await fileData.arrayBuffer());
    const isHeic = mediaType === "image/heic" || mediaType === "image/heif";

    try {
      const { output } = await generateStructuredObject({
        tier: "fast",
        schema: receiptExtractionSchema,
        schemaName: "receipt_or_invoice_extraction",
        temperature: 0.1,
        abortSignal: AbortSignal.timeout(EXTRACTION_TIMEOUT_MS),
        instructions: EXTRACTION_INSTRUCTIONS,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Extract the structured receipt or invoice fields from this image.",
              },
              isHeic
                ? {
                    type: "file",
                    data: bytes,
                    mediaType,
                  }
                : {
                    type: "image",
                    image: bytes,
                    mediaType,
                  },
            ],
          },
        ],
      });

      return {
        extracted: normalizeExtractedReceiptData(output, fileName),
        extractedText: null,
      };
    } catch (error) {
      logger.warn("Image receipt extraction failed", {
        fileName,
        mimetype: mediaType,
        error: error instanceof Error ? error.message : String(error),
      });
      return { extracted: null, extractedText: null };
    }
  }

  // 3. Text / Office document fallback via loadDocument (unpdf / officeparser / rtf / csv)
  try {
    extractedText = await loadDocument({
      content: fileData,
      metadata: { mimetype: normalizedMime },
    });
  } catch (error) {
    logger.warn("Unsupported or unreadable file type for inbox extraction", {
      fileName,
      mimetype: normalizedMime,
      error: error instanceof Error ? error.message : String(error),
    });
    return { extracted: null, extractedText: null };
  }

  if (!extractedText) {
    return { extracted: null, extractedText: null };
  }

  try {
    const { output } = await generateStructuredObject({
      tier: "fast",
      schema: receiptExtractionSchema,
      schemaName: "receipt_or_invoice_extraction",
      temperature: 0.1,
      abortSignal: AbortSignal.timeout(EXTRACTION_TIMEOUT_MS),
      instructions: EXTRACTION_INSTRUCTIONS,
      prompt: `Extract structured receipt or invoice fields from the following document text:\n\n${getContentSample(extractedText, 2000)}`,
    });

    return {
      extracted: normalizeExtractedReceiptData(output, fileName),
      extractedText,
    };
  } catch (error) {
    logger.warn("Structured extraction from document text failed", {
      fileName,
      mimetype: normalizedMime,
      error: error instanceof Error ? error.message : String(error),
    });
    return { extracted: null, extractedText };
  }
}

// ============================================================================
// Pure Transaction Matching & Scoring Engine
// ============================================================================

export type InboxMatchInput = {
  id: string;
  displayName: string | null;
  amount: number | null;
  currency: string | null;
  baseAmount?: number | null;
  baseCurrency?: string | null;
  date: string | null;
  type: "invoice" | "expense" | "other" | null;
  website?: string | null;
  invoiceNumber?: string | null;
};

export type TransactionMatchCandidate = {
  id: string;
  name: string;
  merchantName?: string | null;
  counterpartyName?: string | null;
  description?: string | null;
  amount: number;
  currency: string;
  baseAmount?: number | null;
  baseCurrency?: string | null;
  date: string;
};

export type MatchClassification =
  "auto_matched" | "high_confidence" | "suggested";

export type ScoredTransactionCandidate = {
  transactionId: string;
  name: string;
  amount: number;
  currency: string;
  date: string;
  amountScore: number;
  currencyScore: number;
  dateScore: number;
  nameScore: number;
  confidenceScore: number;
  isExactAmount: boolean;
  isSameCurrency: boolean;
  matchType: MatchClassification | null;
};

export function normalizeMerchantTokens(
  input: string | null | undefined,
): string[] {
  if (!input) {
    return [];
  }

  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0 && !COMPANY_SUFFIXES.has(token));
}

function diceBigramSimilarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) {
    return a === b && a.length > 0 ? 1 : 0;
  }

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }

  let matches = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      matches++;
      bigramsA.set(bg, count - 1);
    }
  }

  return (2 * matches) / (a.length - 1 + (b.length - 1));
}

function extractDomainRootToken(website: string | null | undefined): string {
  if (!website) {
    return "";
  }
  const cleaned = removeProtocolFromDomain(website);
  return cleaned?.split(".")[0]?.toLowerCase() ?? "";
}

export function scoreNameSimilarity(
  inboxItem: Pick<InboxMatchInput, "displayName" | "website" | "invoiceNumber">,
  candidate: Pick<
    TransactionMatchCandidate,
    "name" | "merchantName" | "counterpartyName" | "description"
  >,
): number {
  const scores: number[] = [];

  const searchable = normalizeMerchantTokens(
    [
      candidate.name,
      candidate.merchantName,
      candidate.counterpartyName,
      candidate.description,
    ]
      .filter(Boolean)
      .join(" "),
  ).join(" ");

  const normalizedInvoiceNumber = normalizeMerchantTokens(
    inboxItem.invoiceNumber,
  ).join(" ");
  if (
    normalizedInvoiceNumber.length >= 4 &&
    searchable.includes(normalizedInvoiceNumber)
  ) {
    scores.push(0.95);
  }

  const domainToken = extractDomainRootToken(inboxItem.website);
  if (domainToken.length >= 4 && searchable.includes(domainToken)) {
    scores.push(0.88);
  }

  const inboxTokens = normalizeMerchantTokens(inboxItem.displayName);
  if (inboxTokens.length > 0) {
    const inboxJoined = inboxTokens.join(" ");
    const inboxConcat = inboxTokens.join("");
    const inboxSet = new Set(inboxTokens);

    const targets = [
      candidate.merchantName,
      candidate.counterpartyName,
      candidate.name,
      candidate.description,
    ];

    for (const target of targets) {
      const targetTokens = normalizeMerchantTokens(target);
      if (targetTokens.length === 0) {
        continue;
      }

      const targetJoined = targetTokens.join(" ");
      const targetConcat = targetTokens.join("");

      if (inboxJoined === targetJoined || inboxConcat === targetConcat) {
        scores.push(1.0);
        continue;
      }

      if (
        inboxJoined.length >= 3 &&
        targetJoined.length >= 3 &&
        (inboxJoined.includes(targetJoined) ||
          targetJoined.includes(inboxJoined))
      ) {
        scores.push(0.88);
      }

      if (
        inboxConcat.length >= 4 &&
        targetConcat.length >= 4 &&
        (inboxConcat.includes(targetConcat) ||
          targetConcat.includes(inboxConcat))
      ) {
        scores.push(0.85);
      }

      const targetSet = new Set(targetTokens);
      let intersection = 0;
      for (const token of inboxSet) {
        if (targetSet.has(token)) {
          intersection++;
        }
      }
      const union = new Set([...inboxSet, ...targetSet]).size;
      if (union > 0) {
        scores.push(intersection / union);
      }

      if (
        inboxTokens[0] &&
        targetTokens[0] &&
        inboxTokens[0].length >= 3 &&
        inboxTokens[0] === targetTokens[0]
      ) {
        scores.push(0.65);
      }

      const dice = diceBigramSimilarity(inboxConcat, targetConcat);
      if (dice >= 0.5) {
        scores.push(dice * 0.85);
      }
    }
  }

  return scores.length > 0 ? Math.min(1, Math.max(...scores)) : 0;
}

export function scoreAmountSimilarity(
  inboxItem: Pick<
    InboxMatchInput,
    "amount" | "currency" | "baseAmount" | "baseCurrency"
  >,
  candidate: Pick<
    TransactionMatchCandidate,
    "amount" | "currency" | "baseAmount" | "baseCurrency"
  >,
): { amountScore: number; isExactAmount: boolean } {
  if (inboxItem.amount === null || inboxItem.amount === undefined) {
    return { amountScore: 0.4, isExactAmount: false };
  }

  const inboxAbs = Math.abs(inboxItem.amount);
  const txAbs = Math.abs(candidate.amount);

  if (inboxAbs === 0 || txAbs === 0) {
    return { amountScore: 0, isExactAmount: false };
  }

  const sameCurrency =
    !inboxItem.currency ||
    !candidate.currency ||
    inboxItem.currency.toUpperCase() === candidate.currency.toUpperCase();

  if (sameCurrency) {
    const diff = Math.abs(inboxAbs - txAbs);
    const pctDiff = diff / Math.max(inboxAbs, txAbs);
    const isExactAmount = diff < 0.01;

    if (isExactAmount) return { amountScore: 1.0, isExactAmount: true };
    if (pctDiff <= 0.01) return { amountScore: 0.96, isExactAmount: false };
    if (pctDiff <= 0.02) return { amountScore: 0.92, isExactAmount: false };
    if (pctDiff <= 0.05) return { amountScore: 0.82, isExactAmount: false };
    if (pctDiff <= 0.1) return { amountScore: 0.55, isExactAmount: false };
    return { amountScore: 0, isExactAmount: false };
  }

  // Cross-currency comparison via baseAmount if both share baseCurrency
  if (
    inboxItem.baseAmount != null &&
    candidate.baseAmount != null &&
    inboxItem.baseCurrency &&
    candidate.baseCurrency &&
    inboxItem.baseCurrency.toUpperCase() ===
      candidate.baseCurrency.toUpperCase()
  ) {
    const base1 = Math.abs(inboxItem.baseAmount);
    const base2 = Math.abs(candidate.baseAmount);
    const pctDiff = Math.abs(base1 - base2) / Math.max(base1, base2, 1e-9);

    if (pctDiff <= 0.02) return { amountScore: 0.9, isExactAmount: false };
    if (pctDiff <= 0.05) return { amountScore: 0.8, isExactAmount: false };
    if (pctDiff <= 0.1) return { amountScore: 0.6, isExactAmount: false };
    return { amountScore: 0, isExactAmount: false };
  }

  return { amountScore: 0, isExactAmount: false };
}

export function scoreCurrencySimilarity(
  inboxCurrency: string | null | undefined,
  txCurrency: string | null | undefined,
  inboxBaseCurrency?: string | null,
  txBaseCurrency?: string | null,
): { currencyScore: number; isSameCurrency: boolean } {
  if (!inboxCurrency || !txCurrency) {
    return { currencyScore: 0.5, isSameCurrency: false };
  }

  if (inboxCurrency.toUpperCase() === txCurrency.toUpperCase()) {
    return { currencyScore: 1.0, isSameCurrency: true };
  }

  if (
    inboxBaseCurrency &&
    txBaseCurrency &&
    inboxBaseCurrency.toUpperCase() === txBaseCurrency.toUpperCase()
  ) {
    return { currencyScore: 0.7, isSameCurrency: false };
  }

  return { currencyScore: 0.2, isSameCurrency: false };
}

export function scoreDateProximity(
  inboxDate: string | null | undefined,
  txDate: string | null | undefined,
  inboxType: "invoice" | "expense" | "other" | null | undefined,
): number {
  if (!isValidIsoDate(inboxDate) || !isValidIsoDate(txDate)) {
    return 0.5;
  }

  const inboxMs = Date.parse(`${inboxDate}T00:00:00Z`);
  const txMs = Date.parse(`${txDate}T00:00:00Z`);
  const signedDays = Math.round((txMs - inboxMs) / (1000 * 60 * 60 * 24));
  const absDays = Math.abs(signedDays);

  if (absDays === 0) return 1.0;
  if (absDays <= 1) return 0.96;
  if (absDays <= 3) return 0.92;
  if (absDays <= 7) return 0.82;
  if (absDays <= EXPENSE_DATE_WINDOW_DAYS) return 0.68;

  if (
    inboxType === "invoice" &&
    signedDays > EXPENSE_DATE_WINDOW_DAYS &&
    signedDays <= INVOICE_FUTURE_WINDOW_DAYS
  ) {
    // Invoices are routinely settled on Net 30 / Net 60 / Net 90 terms
    return 0.76;
  }

  return 0.15;
}

export function scoreInboxTransactionCandidate(
  inboxItem: InboxMatchInput,
  candidate: TransactionMatchCandidate,
): ScoredTransactionCandidate {
  const { amountScore, isExactAmount } = scoreAmountSimilarity(
    inboxItem,
    candidate,
  );
  const { currencyScore, isSameCurrency } = scoreCurrencySimilarity(
    inboxItem.currency,
    candidate.currency,
    inboxItem.baseCurrency,
    candidate.baseCurrency,
  );
  const dateScore = scoreDateProximity(
    inboxItem.date,
    candidate.date,
    inboxItem.type,
  );
  const nameScore = scoreNameSimilarity(inboxItem, candidate);

  let confidence =
    amountScore * 0.45 +
    nameScore * 0.3 +
    dateScore * 0.15 +
    currencyScore * 0.1;

  // High-signal combinations
  if (isExactAmount && isSameCurrency && nameScore >= 0.8 && dateScore >= 0.9) {
    confidence = Math.max(confidence, 0.96);
  } else if (
    isExactAmount &&
    isSameCurrency &&
    nameScore >= 0.5 &&
    dateScore >= 0.8
  ) {
    confidence = Math.max(confidence, 0.9);
  } else if (isExactAmount && isSameCurrency && dateScore >= 0.8) {
    // Exact amount + same currency + within 7 days (handles opaque card descriptors)
    confidence = Math.max(confidence, 0.74);
  }

  // Guardrails: never suggest completely mismatched amounts or weak non-exact noise
  if (amountScore === 0) {
    confidence = Math.min(confidence, 0.35);
  }

  if (nameScore === 0 && !isExactAmount) {
    confidence *= 0.55;
  }

  if (dateScore < 0.25) {
    confidence *= 0.6;
  }

  const roundedConfidence =
    Math.round(Math.max(0, Math.min(1, confidence)) * 1000) / 1000;

  let matchType: MatchClassification | null = null;
  if (
    roundedConfidence >= AUTO_MATCH_CONFIDENCE_THRESHOLD &&
    isExactAmount &&
    isSameCurrency &&
    nameScore >= 0.8 &&
    dateScore >= 0.9 &&
    isValidIsoDate(inboxItem.date)
  ) {
    matchType = "auto_matched";
  } else if (roundedConfidence >= HIGH_CONFIDENCE_THRESHOLD) {
    matchType = "high_confidence";
  } else if (roundedConfidence >= SUGGESTION_CONFIDENCE_THRESHOLD) {
    matchType = "suggested";
  }

  return {
    transactionId: candidate.id,
    name: candidate.name,
    amount: candidate.amount,
    currency: candidate.currency,
    date: candidate.date,
    amountScore: Math.round(amountScore * 1000) / 1000,
    currencyScore: Math.round(currencyScore * 1000) / 1000,
    dateScore: Math.round(dateScore * 1000) / 1000,
    nameScore: Math.round(nameScore * 1000) / 1000,
    confidenceScore: roundedConfidence,
    isExactAmount,
    isSameCurrency,
    matchType,
  };
}

export function selectBestTransactionMatch(
  inboxItem: InboxMatchInput,
  candidates: ReadonlyArray<TransactionMatchCandidate>,
): ScoredTransactionCandidate | null {
  let best: ScoredTransactionCandidate | null = null;

  for (const candidate of candidates) {
    const scored = scoreInboxTransactionCandidate(inboxItem, candidate);
    if (!scored.matchType) {
      continue;
    }

    if (!best || scored.confidenceScore > best.confidenceScore) {
      best = scored;
    }
  }

  return best;
}

// ============================================================================
// Database Candidate Lookup & Persistence
// ============================================================================

async function fetchCandidateTransactions(
  db: Database,
  params: {
    teamId: string;
    inboxItem: InboxMatchInput;
    excludeTransactionIds?: Set<string>;
  },
): Promise<TransactionMatchCandidate[]> {
  if (typeof db.select !== "function") {
    return [];
  }

  const { teamId, inboxItem, excludeTransactionIds } = params;
  const conditions = [
    eq(transactions.teamId, teamId),
    inArray(transactions.status, ["posted", "pending"]),
    notExists(
      db
        .select({ id: transactionAttachments.id })
        .from(transactionAttachments)
        .where(
          and(
            eq(transactionAttachments.transactionId, transactions.id),
            eq(transactionAttachments.teamId, teamId),
          ),
        ),
    ),
    notExists(
      db
        .select({ id: transactionMatchSuggestions.id })
        .from(transactionMatchSuggestions)
        .where(
          and(
            eq(transactionMatchSuggestions.transactionId, transactions.id),
            eq(transactionMatchSuggestions.teamId, teamId),
            eq(transactionMatchSuggestions.status, "pending"),
          ),
        ),
    ),
    notExists(
      db
        .select({ id: transactionMatchSuggestions.id })
        .from(transactionMatchSuggestions)
        .where(
          and(
            eq(transactionMatchSuggestions.transactionId, transactions.id),
            eq(transactionMatchSuggestions.inboxId, inboxItem.id),
            eq(transactionMatchSuggestions.teamId, teamId),
            inArray(transactionMatchSuggestions.status, [
              "declined",
              "unmatched",
            ]),
          ),
        ),
    ),
  ];

  if (isValidIsoDate(inboxItem.date)) {
    if (inboxItem.type === "invoice") {
      conditions.push(
        sql`${transactions.date} BETWEEN ${inboxItem.date}::date - INTERVAL '${sql.raw(String(INVOICE_PAST_WINDOW_DAYS))} days' AND ${inboxItem.date}::date + INTERVAL '${sql.raw(String(INVOICE_FUTURE_WINDOW_DAYS))} days'`,
      );
    } else {
      conditions.push(
        sql`${transactions.date} BETWEEN ${inboxItem.date}::date - INTERVAL '${sql.raw(String(EXPENSE_DATE_WINDOW_DAYS))} days' AND ${inboxItem.date}::date + INTERVAL '${sql.raw(String(EXPENSE_DATE_WINDOW_DAYS))} days'`,
      );
    }
  } else {
    conditions.push(
      sql`${transactions.date} >= CURRENT_DATE - INTERVAL '${sql.raw(String(FALLBACK_LOOKBACK_DAYS))} days'`,
    );
  }

  if (excludeTransactionIds && excludeTransactionIds.size > 0) {
    conditions.push(
      sql`${transactions.id} NOT IN (${sql.join(
        [...excludeTransactionIds].map((id) => sql.param(id)),
        sql`, `,
      )})`,
    );
  }

  const orderByClauses = [];
  if (inboxItem.amount !== null && inboxItem.amount !== undefined) {
    const absAmount = Math.abs(inboxItem.amount);
    orderByClauses.push(
      sql`ABS(ABS(${transactions.amount}) - ${absAmount}) / GREATEST(1.0, ${absAmount}) ASC`,
    );
  }
  if (isValidIsoDate(inboxItem.date)) {
    orderByClauses.push(
      sql`ABS(${transactions.date} - ${inboxItem.date}::date) ASC`,
    );
  }
  orderByClauses.push(desc(transactions.date));

  const rows = await db
    .select({
      id: transactions.id,
      name: transactions.name,
      merchantName: transactions.merchantName,
      counterpartyName: transactions.counterpartyName,
      description: transactions.description,
      amount: transactions.amount,
      currency: transactions.currency,
      baseAmount: transactions.baseAmount,
      baseCurrency: transactions.baseCurrency,
      date: transactions.date,
    })
    .from(transactions)
    .where(and(...conditions))
    .orderBy(...orderByClauses)
    .limit(100);

  return rows;
}

export type InboxMatchOutcome = {
  inboxId: string;
  status: "done" | "suggested_match" | "pending" | "no_match";
  action: "auto_matched" | "suggestion_created" | "no_match";
  matched: boolean;
  suggestionCreated: boolean;
  transactionId?: string;
  confidenceScore?: number;
};

export async function matchInboxItemInline(
  db: Database,
  params: {
    teamId: string;
    inboxItem: InboxMatchInput;
    noMatchStatus: "pending" | "no_match";
    excludeTransactionIds?: Set<string>;
  },
): Promise<InboxMatchOutcome> {
  const { teamId, inboxItem, noMatchStatus, excludeTransactionIds } = params;

  // Need at least an amount or a non-generic displayName to match reliably
  const hasMatchableMetadata =
    (inboxItem.amount !== null && inboxItem.amount !== undefined) ||
    Boolean(inboxItem.displayName?.trim());

  if (!hasMatchableMetadata) {
    await updateInboxStatus(db, {
      id: inboxItem.id,
      status: noMatchStatus,
    });
    return {
      inboxId: inboxItem.id,
      status: noMatchStatus,
      action: "no_match",
      matched: false,
      suggestionCreated: false,
    };
  }

  const candidates = await fetchCandidateTransactions(db, {
    teamId,
    inboxItem,
    excludeTransactionIds,
  });

  const bestMatch = selectBestTransactionMatch(inboxItem, candidates);

  if (!bestMatch?.matchType) {
    await updateInboxStatus(db, {
      id: inboxItem.id,
      status: noMatchStatus,
    });

    return {
      inboxId: inboxItem.id,
      status: noMatchStatus,
      action: "no_match",
      matched: false,
      suggestionCreated: false,
    };
  }

  excludeTransactionIds?.add(bestMatch.transactionId);

  if (bestMatch.matchType === "auto_matched") {
    await createMatchSuggestion(db, {
      teamId,
      inboxId: inboxItem.id,
      transactionId: bestMatch.transactionId,
      confidenceScore: bestMatch.confidenceScore,
      amountScore: bestMatch.amountScore,
      currencyScore: bestMatch.currencyScore,
      dateScore: bestMatch.dateScore,
      nameScore: bestMatch.nameScore,
      matchType: "auto_matched",
      status: "confirmed",
      matchDetails: {
        autoMatched: true,
        source: "inline_processing",
        calculatedAt: new Date().toISOString(),
        scores: {
          amount: bestMatch.amountScore,
          currency: bestMatch.currencyScore,
          date: bestMatch.dateScore,
          name: bestMatch.nameScore,
        },
      },
    });

    await matchTransaction(db, {
      id: inboxItem.id,
      transactionId: bestMatch.transactionId,
      teamId,
    });

    return {
      inboxId: inboxItem.id,
      status: "done",
      action: "auto_matched",
      matched: true,
      suggestionCreated: false,
      transactionId: bestMatch.transactionId,
      confidenceScore: bestMatch.confidenceScore,
    };
  }

  const suggestionRow = await createMatchSuggestion(db, {
    teamId,
    inboxId: inboxItem.id,
    transactionId: bestMatch.transactionId,
    confidenceScore: bestMatch.confidenceScore,
    amountScore: bestMatch.amountScore,
    currencyScore: bestMatch.currencyScore,
    dateScore: bestMatch.dateScore,
    nameScore: bestMatch.nameScore,
    matchType: bestMatch.matchType,
    status: "pending",
    matchDetails: {
      source: "inline_processing",
      calculatedAt: new Date().toISOString(),
      scores: {
        amount: bestMatch.amountScore,
        currency: bestMatch.currencyScore,
        date: bestMatch.dateScore,
        name: bestMatch.nameScore,
      },
    },
  });

  if (!suggestionRow) {
    await updateInboxStatus(db, {
      id: inboxItem.id,
      status: noMatchStatus,
    });

    return {
      inboxId: inboxItem.id,
      status: noMatchStatus,
      action: "no_match",
      matched: false,
      suggestionCreated: false,
    };
  }

  await updateInboxStatus(db, {
    id: inboxItem.id,
    status: "suggested_match",
  });

  return {
    inboxId: inboxItem.id,
    status: "suggested_match",
    action: "suggestion_created",
    matched: false,
    suggestionCreated: true,
    transactionId: bestMatch.transactionId,
    confidenceScore: bestMatch.confidenceScore,
  };
}

// ============================================================================
// Vault Document Completion Helper (P2 #1 slice)
// ============================================================================

async function markVaultDocumentCompleted(
  db: Database,
  params: {
    teamId: string;
    filePath: string[];
    extracted: ExtractedReceiptData | null;
    extractedText?: string | null;
  },
): Promise<void> {
  const fileName = params.filePath.join("/");
  if (!fileName) {
    return;
  }

  const fallbackTitle = params.filePath.at(-1) ?? undefined;

  try {
    await updateDocumentByFileName(db, {
      fileName,
      teamId: params.teamId,
      title: params.extracted?.title ?? fallbackTitle,
      summary: params.extracted?.description ?? undefined,
      date: params.extracted?.date ?? undefined,
      language: params.extracted?.language ?? undefined,
      body: params.extractedText ?? undefined,
      processingStatus: "completed",
    });
  } catch (error) {
    logger.warn("Failed to mark Vault document completed", {
      teamId: params.teamId,
      fileName,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function downloadVaultFile(filePath: string[]): Promise<Blob | null> {
  const storagePath = filePath.join("/");
  if (!storagePath) {
    return null;
  }

  try {
    const supabase = await createAdminClient();
    if (!supabase?.storage?.from) {
      return null;
    }

    const { data, error } = await supabase.storage
      .from("vault")
      .download(storagePath);

    if (error || !data) {
      logger.warn("Failed to download file from Vault storage", {
        storagePath,
        error: error?.message,
      });
      return null;
    }

    return data;
  } catch (error) {
    logger.warn("Error downloading file from Vault storage", {
      storagePath,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

async function runWithConcurrency<T, R>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runNext(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current]!, current);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runNext()));
  return results;
}

// ============================================================================
// Public Orchestrators for tRPC Routers
// ============================================================================

export type ProcessInboxAttachmentInput = {
  filePath: string[];
  mimetype: string;
  size: number;
  referenceId?: string;
  website?: string;
  senderEmail?: string;
  inboxAccountId?: string;
};

export type ProcessInboxAttachmentResult = {
  id: string;
  inboxId: string | null;
  filePath: string[];
  status: "done" | "suggested_match" | "pending" | "no_match";
  matched: boolean;
  suggestionCreated: boolean;
  extracted: boolean;
};

export async function processInboxAttachmentsInline(
  db: Database,
  params: {
    teamId: string;
    items: ReadonlyArray<ProcessInboxAttachmentInput>;
    concurrency?: number;
  },
): Promise<ProcessInboxAttachmentResult[]> {
  const { teamId, items, concurrency = DEFAULT_CONCURRENCY } = params;
  if (items.length === 0) {
    return [];
  }

  // Stage 1: Download & extract metadata concurrently (bounded concurrency, best-effort per item)
  const extractedEntries = await runWithConcurrency(
    items,
    concurrency,
    async (item) => {
      const fileName = item.filePath.at(-1) ?? null;

      try {
        const existingInbox = await getInboxByFilePath(db, {
          filePath: item.filePath,
          teamId,
        });

        let extracted: ExtractedReceiptData | null = null;
        let extractedText: string | null = null;

        if (isAIConfigured()) {
          const fileData = await downloadVaultFile(item.filePath);
          if (fileData) {
            const extractionResult = await extractReceiptOrInvoiceData({
              fileData,
              mimetype: item.mimetype,
              fileName,
            });
            extracted = extractionResult.extracted;
            extractedText = extractionResult.extractedText;
          }
        }

        await markVaultDocumentCompleted(db, {
          teamId,
          filePath: item.filePath,
          extracted,
          extractedText,
        });

        if (!existingInbox?.id) {
          return {
            item,
            inboxItem: null as InboxMatchInput | null,
            extracted: Boolean(extracted),
          };
        }

        const displayName =
          extracted?.displayName ??
          existingInbox.displayName ??
          fileName ??
          undefined;
        const website =
          extracted?.website ??
          removeProtocolFromDomain(item.website ?? null) ??
          undefined;

        const updated = await updateInboxWithProcessedData(db, {
          id: existingInbox.id,
          displayName,
          amount: extracted?.amount ?? undefined,
          currency: extracted?.currency ?? undefined,
          date: extracted?.date ?? undefined,
          type: extracted?.type ?? undefined,
          taxAmount: extracted?.taxAmount ?? undefined,
          taxRate: extracted?.taxRate ?? undefined,
          taxType: extracted?.taxType ?? undefined,
          website,
          description: extracted?.description ?? undefined,
          invoiceNumber: extracted?.invoiceNumber ?? undefined,
          status: "pending",
        });

        const matchInput: InboxMatchInput = {
          id: existingInbox.id,
          displayName: updated?.displayName ?? displayName ?? null,
          amount: updated?.amount ?? extracted?.amount ?? null,
          currency: updated?.currency ?? extracted?.currency ?? null,
          date: updated?.date ?? extracted?.date ?? null,
          type:
            (updated?.type as "invoice" | "expense" | "other" | null) ??
            extracted?.type ??
            null,
          website: updated?.website ?? website ?? null,
          invoiceNumber:
            updated?.invoiceNumber ?? extracted?.invoiceNumber ?? null,
        };

        return {
          item,
          inboxItem: matchInput,
          extracted: Boolean(extracted),
        };
      } catch (error) {
        logger.error("Failed to extract inbox attachment", {
          teamId,
          filePath: item.filePath.join("/"),
          error: error instanceof Error ? error.message : String(error),
        });

        await markVaultDocumentCompleted(db, {
          teamId,
          filePath: item.filePath,
          extracted: null,
        });

        return {
          item,
          inboxItem: null as InboxMatchInput | null,
          extracted: false,
        };
      }
    },
  );

  // Stage 2: Sequential SQL matching so two receipts in the same batch never claim the same transaction
  const claimedTransactionIds = new Set<string>();
  const results: ProcessInboxAttachmentResult[] = [];

  for (const entry of extractedEntries) {
    const jobId = `inbox-${entry.item.filePath.join("/")}`;

    if (!entry.inboxItem) {
      results.push({
        id: jobId,
        inboxId: null,
        filePath: entry.item.filePath,
        status: "pending",
        matched: false,
        suggestionCreated: false,
        extracted: entry.extracted,
      });
      continue;
    }

    try {
      const outcome = await matchInboxItemInline(db, {
        teamId,
        inboxItem: entry.inboxItem,
        noMatchStatus: "pending",
        excludeTransactionIds: claimedTransactionIds,
      });

      results.push({
        id: jobId,
        inboxId: entry.inboxItem.id,
        filePath: entry.item.filePath,
        status: outcome.status,
        matched: outcome.matched,
        suggestionCreated: outcome.suggestionCreated,
        extracted: entry.extracted,
      });
    } catch (error) {
      logger.error("Failed to match inbox item inline", {
        teamId,
        inboxId: entry.inboxItem.id,
        error: error instanceof Error ? error.message : String(error),
      });

      await updateInboxStatus(db, {
        id: entry.inboxItem.id,
        status: "pending",
      }).catch(() => {});

      results.push({
        id: jobId,
        inboxId: entry.inboxItem.id,
        filePath: entry.item.filePath,
        status: "pending",
        matched: false,
        suggestionCreated: false,
        extracted: entry.extracted,
      });
    }
  }

  return results;
}

export type RetryInboxMatchingResult = {
  jobId: string;
  inboxId: string;
  status: "done" | "suggested_match" | "pending" | "no_match";
  action:
    | "already_matched"
    | "auto_matched"
    | "suggestion_created"
    | "no_match";
  matched: boolean;
  suggestionCreated: boolean;
  transactionId?: string;
  confidenceScore?: number;
};

export async function retryInboxMatchingInline(
  db: Database,
  params: {
    teamId: string;
    inboxId: string;
  },
): Promise<RetryInboxMatchingResult | null> {
  const { teamId, inboxId } = params;
  const item = await getInboxById(db, { id: inboxId, teamId });

  if (!item) {
    return null;
  }

  if (item.transactionId) {
    return {
      jobId: `inbox-match-${inboxId}`,
      inboxId,
      status: "done",
      action: "already_matched",
      matched: true,
      suggestionCreated: false,
      transactionId: item.transactionId,
    };
  }

  let settled = false;

  try {
    await updateInboxStatus(db, { id: inboxId, status: "analyzing" });

    let displayName = item.displayName;
    let amount = item.amount;
    let currency = item.currency;
    let date = item.date;
    let type = item.type as "invoice" | "expense" | "other" | null;
    let website = item.website;
    let invoiceNumber: string | null = null;

    const needsExtraction =
      (amount === null ||
        amount === undefined ||
        !date ||
        !currency ||
        !displayName ||
        displayName === item.fileName) &&
      Boolean(item.filePath && item.filePath.length > 0);

    if (needsExtraction && item.filePath && item.filePath.length > 0) {
      let extracted: ExtractedReceiptData | null = null;
      let extractedText: string | null = null;

      if (isAIConfigured()) {
        const fileData = await downloadVaultFile(item.filePath);
        if (fileData) {
          const result = await extractReceiptOrInvoiceData({
            fileData,
            mimetype: item.contentType ?? "application/octet-stream",
            fileName: item.fileName ?? item.filePath.at(-1) ?? null,
          });
          extracted = result.extracted;
          extractedText = result.extractedText;
        }
      }

      await markVaultDocumentCompleted(db, {
        teamId,
        filePath: item.filePath,
        extracted,
        extractedText,
      });

      if (extracted) {
        // Preserve user-edited displayName/amount when already set to non-filename values
        const nextDisplayName =
          !displayName || displayName === item.fileName
            ? (extracted.displayName ?? displayName ?? undefined)
            : displayName;
        const nextAmount = amount ?? extracted.amount ?? undefined;
        const nextCurrency = currency ?? extracted.currency ?? undefined;
        const nextDate = date ?? extracted.date ?? undefined;
        const nextType =
          type && type !== "other" ? type : (extracted.type ?? undefined);
        const nextWebsite = website ?? extracted.website ?? undefined;

        const updated = await updateInboxWithProcessedData(db, {
          id: inboxId,
          displayName: nextDisplayName,
          amount: nextAmount,
          currency: nextCurrency,
          date: nextDate,
          type: nextType,
          taxAmount: item.taxAmount ?? extracted.taxAmount ?? undefined,
          taxRate: item.taxRate ?? extracted.taxRate ?? undefined,
          taxType: item.taxType ?? extracted.taxType ?? undefined,
          website: nextWebsite,
          description: item.description ?? extracted.description ?? undefined,
          invoiceNumber: extracted.invoiceNumber ?? undefined,
          status: "analyzing",
        });

        displayName = updated?.displayName ?? nextDisplayName ?? null;
        amount = updated?.amount ?? nextAmount ?? null;
        currency = updated?.currency ?? nextCurrency ?? null;
        date = updated?.date ?? nextDate ?? null;
        type =
          (updated?.type as "invoice" | "expense" | "other" | null) ??
          nextType ??
          null;
        website = updated?.website ?? nextWebsite ?? null;
        invoiceNumber =
          updated?.invoiceNumber ?? extracted.invoiceNumber ?? null;
      }
    }

    const outcome = await matchInboxItemInline(db, {
      teamId,
      inboxItem: {
        id: inboxId,
        displayName,
        amount,
        currency,
        date,
        type,
        website,
        invoiceNumber,
      },
      noMatchStatus: "no_match",
    });

    settled = true;

    return {
      jobId: `inbox-match-${inboxId}`,
      ...outcome,
    };
  } catch (error) {
    logger.error("Failed to retry inbox matching inline", {
      teamId,
      inboxId,
      error: error instanceof Error ? error.message : String(error),
    });

    return {
      jobId: `inbox-match-${inboxId}`,
      inboxId,
      status: "no_match",
      action: "no_match",
      matched: false,
      suggestionCreated: false,
    };
  } finally {
    if (!settled) {
      await updateInboxStatus(db, {
        id: inboxId,
        status: "no_match",
      }).catch(() => {});
    }
  }
}

export type ProcessTransactionAttachmentInput = {
  transactionId: string;
  mimetype: string;
  filePath: string[];
};

export type ProcessTransactionAttachmentResult = {
  id: string;
  transactionId: string;
  taxApplied: boolean;
};

export async function processTransactionAttachmentsInline(
  db: Database,
  params: {
    teamId: string;
    items: ReadonlyArray<ProcessTransactionAttachmentInput>;
    concurrency?: number;
  },
): Promise<ProcessTransactionAttachmentResult[]> {
  const { teamId, items, concurrency = DEFAULT_CONCURRENCY } = params;
  if (items.length === 0) {
    return [];
  }

  return runWithConcurrency(items, concurrency, async (item) => {
    const fileName = item.filePath.at(-1) ?? null;
    let extracted: ExtractedReceiptData | null = null;
    let extractedText: string | null = null;
    let taxApplied = false;

    try {
      if (isAIConfigured()) {
        const fileData = await downloadVaultFile(item.filePath);
        if (fileData) {
          const extractionResult = await extractReceiptOrInvoiceData({
            fileData,
            mimetype: item.mimetype,
            fileName,
          });
          extracted = extractionResult.extracted;
          extractedText = extractionResult.extractedText;
        }
      }

      if (extracted && typeof db.update === "function") {
        const taxUpdates: {
          taxAmount?: number;
          taxRate?: number;
          taxType?: string;
        } = {};

        if (extracted.taxAmount !== null && extracted.taxAmount > 0) {
          taxUpdates.taxAmount = extracted.taxAmount;
        }

        if (
          extracted.taxRate !== null &&
          extracted.taxRate > 0 &&
          extracted.taxType
        ) {
          taxUpdates.taxRate = extracted.taxRate;
          taxUpdates.taxType = extracted.taxType;
        }

        if (Object.keys(taxUpdates).length > 0) {
          await db
            .update(transactions)
            .set(taxUpdates)
            .where(
              and(
                eq(transactions.id, item.transactionId),
                eq(transactions.teamId, teamId),
              ),
            );
          taxApplied = true;
        }
      }
    } catch (error) {
      logger.warn("Failed inline transaction attachment tax extraction", {
        teamId,
        transactionId: item.transactionId,
        filePath: item.filePath.join("/"),
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      await markVaultDocumentCompleted(db, {
        teamId,
        filePath: item.filePath,
        extracted,
        extractedText,
      });
    }

    return {
      id: `attachment-${item.transactionId}`,
      transactionId: item.transactionId,
      taxApplied,
    };
  });
}
