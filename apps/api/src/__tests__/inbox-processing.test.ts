import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { Database } from "@midday/db/client";
import { documents, inbox, transactions } from "@midday/db/schema";
import { remove } from "@midday/supabase/storage";
import { Hono } from "hono";
import { documentsRouter } from "../rest/routers/documents";
import { inboxRouter as restInboxRouter } from "../rest/routers/inbox";
import type { Context } from "../rest/types";
import {
  type InboxMatchInput,
  isValidIsoDate,
  normalizeExtractedReceiptData,
  processInboxAttachmentsInline,
  processTransactionAttachmentsInline,
  scoreAmountSimilarity,
  scoreDateProximity,
  scoreInboxTransactionCandidate,
  scoreNameSimilarity,
  selectBestTransactionMatch,
  type TransactionMatchCandidate,
} from "../services/inbox-processing";
import { asMock, mockDb, mocks } from "./setup";

describe("inbox-processing: matching & scoring logic", () => {
  const baseInbox: InboxMatchInput = {
    id: "inbox-1",
    displayName: "Starbucks Coffee",
    amount: 14.5,
    currency: "USD",
    date: "2026-03-10",
    type: "expense",
    website: "starbucks.com",
    invoiceNumber: null,
  };

  test("auto-matches exact amount, same currency, strong merchant name, and close date", () => {
    const candidate: TransactionMatchCandidate = {
      id: "tx-exact",
      name: "STARBUCKS COFFEE #412",
      merchantName: "Starbucks Coffee",
      amount: -14.5,
      currency: "USD",
      date: "2026-03-11",
    };

    const scored = scoreInboxTransactionCandidate(baseInbox, candidate);

    expect(scored.isExactAmount).toBe(true);
    expect(scored.isSameCurrency).toBe(true);
    expect(scored.amountScore).toBe(1);
    expect(scored.nameScore).toBeGreaterThanOrEqual(0.8);
    expect(scored.dateScore).toBeGreaterThanOrEqual(0.9);
    expect(scored.confidenceScore).toBeGreaterThanOrEqual(0.95);
    expect(scored.matchType).toBe("auto_matched");
  });

  test("creates a suggestion (not auto-match) for exact amount with opaque bank descriptor", () => {
    const candidate: TransactionMatchCandidate = {
      id: "tx-opaque",
      name: "POS PURCHASE 892341",
      merchantName: null,
      amount: -14.5,
      currency: "USD",
      date: "2026-03-10",
    };

    const scored = scoreInboxTransactionCandidate(baseInbox, candidate);

    expect(scored.isExactAmount).toBe(true);
    expect(scored.matchType).toBe("suggested");
    expect(scored.matchType).not.toBe("auto_matched");
  });

  test("rejects candidates whose amount is far outside tolerance", () => {
    const candidate: TransactionMatchCandidate = {
      id: "tx-wrong-amount",
      name: "Starbucks Coffee",
      merchantName: "Starbucks Coffee",
      amount: -89.0,
      currency: "USD",
      date: "2026-03-10",
    };

    const scored = scoreInboxTransactionCandidate(baseInbox, candidate);

    expect(scored.amountScore).toBe(0);
    expect(scored.confidenceScore).toBeLessThanOrEqual(0.35);
    expect(scored.matchType).toBeNull();
  });

  test("supports Net 30 payment window for invoices while penalizing late expenses", () => {
    const invoiceDateScore = scoreDateProximity(
      "2026-02-01",
      "2026-03-03",
      "invoice",
    );
    const expenseDateScore = scoreDateProximity(
      "2026-02-01",
      "2026-03-03",
      "expense",
    );

    expect(invoiceDateScore).toBeGreaterThanOrEqual(0.75);
    expect(expenseDateScore).toBeLessThan(0.25);
  });

  test("boosts name similarity via invoice number and vendor website domain", () => {
    const invoiceScore = scoreNameSimilarity(
      {
        displayName: "Acme Holdings Ltd",
        website: "https://billing.acmecloud.io/pay",
        invoiceNumber: "INV-2026-991",
      },
      {
        name: "WIRE TRANSFER INV-2026-991",
        merchantName: null,
      },
    );

    const domainScore = scoreNameSimilarity(
      {
        displayName: "Digital Service",
        website: "https://www.linear.app",
        invoiceNumber: null,
      },
      {
        name: "CARD PAYMENT LINEAR",
        merchantName: null,
      },
    );

    expect(invoiceScore).toBeGreaterThanOrEqual(0.95);
    expect(domainScore).toBeGreaterThanOrEqual(0.85);
  });

  test("scores cross-currency amounts via matching baseAmount and baseCurrency", () => {
    const result = scoreAmountSimilarity(
      {
        amount: 100,
        currency: "EUR",
        baseAmount: 108.5,
        baseCurrency: "USD",
      },
      {
        amount: -109.0,
        currency: "USD",
        baseAmount: -109.0,
        baseCurrency: "USD",
      },
    );

    expect(result.amountScore).toBeGreaterThanOrEqual(0.9);
  });

  test("selectBestTransactionMatch chooses the highest confidence valid candidate", () => {
    const candidates: TransactionMatchCandidate[] = [
      {
        id: "tx-noise",
        name: "Random Vendor",
        amount: -500,
        currency: "USD",
        date: "2026-03-10",
      },
      {
        id: "tx-close-amount",
        name: "Starbucks",
        amount: -14.7,
        currency: "USD",
        date: "2026-03-12",
      },
      {
        id: "tx-exact",
        name: "Starbucks Coffee",
        merchantName: "Starbucks",
        amount: -14.5,
        currency: "USD",
        date: "2026-03-10",
      },
    ];

    const best = selectBestTransactionMatch(baseInbox, candidates);

    expect(best?.transactionId).toBe("tx-exact");
    expect(best?.matchType).toBe("auto_matched");
  });
});

describe("inbox-processing: extraction normalization", () => {
  test("validates ISO calendar dates accurately", () => {
    expect(isValidIsoDate("2026-03-15")).toBe(true);
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("not-a-date")).toBe(false);
    expect(isValidIsoDate(null)).toBe(false);
  });

  test("normalizes currency, positive amounts, website root domain, and derives taxRate", () => {
    const normalized = normalizeExtractedReceiptData(
      {
        displayName: "  Acme Cloud Inc.  ",
        amount: -120,
        currency: " eur ",
        date: "2026-03-15",
        type: "invoice",
        taxAmount: 20,
        taxRate: null,
        taxType: "vat",
        website: "https://billing.acmecloud.com/invoices/123",
        description: "Monthly cloud hosting",
        invoiceNumber: "INV-42",
        title: null,
        language: "English",
      },
      "fallback.pdf",
    );

    expect(normalized).toEqual({
      displayName: "Acme Cloud Inc.",
      amount: 120,
      currency: "EUR",
      date: "2026-03-15",
      type: "invoice",
      taxAmount: 20,
      taxRate: 20,
      taxType: "vat",
      website: "acmecloud.com",
      description: "Monthly cloud hosting",
      invoiceNumber: "INV-42",
      title: "Acme Cloud Inc. - 2026-03-15",
      language: "english",
    });
  });

  test("drops invalid date and invalid currency cleanly", () => {
    const normalized = normalizeExtractedReceiptData(
      {
        displayName: "Cafe",
        amount: 9.5,
        currency: "DOLLARS",
        date: "2026-02-30",
        type: "expense",
      },
      "receipt.jpg",
    );

    expect(normalized?.currency).toBeNull();
    expect(normalized?.date).toBeNull();
  });
});

describe("inbox-processing: graceful fallback when AI is unconfigured", () => {
  const savedKeys: Record<string, string | undefined> = {};

  function createPipelineMockDb(options?: {
    inboxRow?: Record<string, unknown> | null;
    candidateTransactions?: TransactionMatchCandidate[];
  }) {
    const updateCalls: Array<{
      table: unknown;
      payload: Record<string, unknown>;
    }> = [];
    const insertCalls: Array<{
      table: unknown;
      payload: Record<string, unknown>;
    }> = [];

    const db = {
      select: mock(() => ({
        from: mock((table: unknown) => ({
          where: mock(() => ({
            orderBy: mock(() => ({
              limit: mock(() => {
                if (table === inbox) {
                  return Promise.resolve(
                    options?.inboxRow ? [options.inboxRow] : [],
                  );
                }
                if (table === transactions) {
                  return Promise.resolve(options?.candidateTransactions ?? []);
                }
                return Promise.resolve([]);
              }),
            })),
            limit: mock(() => Promise.resolve([])),
          })),
        })),
      })),
      update: mock((table: unknown) => ({
        set: mock((payload: Record<string, unknown>) => {
          updateCalls.push({ table, payload });
          return {
            where: mock(() => {
              const result = Promise.resolve() as Promise<void> & {
                returning: ReturnType<typeof mock>;
              };
              result.returning = mock(() => {
                if (table === inbox && options?.inboxRow) {
                  return Promise.resolve([{ ...options.inboxRow, ...payload }]);
                }
                if (table === documents) {
                  return Promise.resolve([{ id: "doc-1" }]);
                }
                return Promise.resolve([]);
              });
              return result;
            }),
          };
        }),
      })),
      insert: mock((table: unknown) => ({
        values: mock((payload: Record<string, unknown>) => {
          insertCalls.push({ table, payload });
          return {
            onConflictDoUpdate: mock(() => ({
              returning: mock(() => Promise.resolve([{ id: "suggestion-1" }])),
            })),
            returning: mock(() => Promise.resolve([{ id: "inserted-1" }])),
          };
        }),
      })),
    };

    return { db: db as unknown as Database, updateCalls, insertCalls };
  }

  beforeEach(() => {
    for (const key of [
      "GOOGLE_GENERATIVE_AI_API_KEY",
      "OPENAI_API_KEY",
      "AI_PROVIDER",
    ]) {
      savedKeys[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedKeys)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  test("completes Vault document and settles inbox status to pending without hanging", async () => {
    const { db, updateCalls } = createPipelineMockDb({
      inboxRow: {
        id: "inbox-99",
        status: "pending",
        createdAt: "2026-03-15T10:00:00Z",
        contentType: "application/pdf",
        displayName: "receipt.pdf",
        amount: null,
        currency: null,
        date: null,
        type: null,
        website: null,
        invoiceNumber: null,
      },
      candidateTransactions: [],
    });

    const results = await processInboxAttachmentsInline(db, {
      teamId: "test-team-id",
      items: [
        {
          filePath: ["test-team-id", "inbox", "receipt.pdf"],
          mimetype: "application/pdf",
          size: 1024,
        },
      ],
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      inboxId: "inbox-99",
      status: "pending",
      matched: false,
      suggestionCreated: false,
      extracted: false,
    });
    expect(
      updateCalls.some(
        (call) =>
          call.table === documents &&
          call.payload.processingStatus === "completed",
      ),
    ).toBe(true);
  });

  test("marks transaction attachment Vault document completed when AI is unconfigured", async () => {
    const { db, updateCalls } = createPipelineMockDb();

    const results = await processTransactionAttachmentsInline(db, {
      teamId: "test-team-id",
      items: [
        {
          transactionId: "tx-1",
          mimetype: "image/png",
          filePath: ["test-team-id", "transactions", "tx-1", "receipt.png"],
        },
      ],
    });

    expect(results).toEqual([
      {
        id: "attachment-tx-1",
        transactionId: "tx-1",
        taxApplied: false,
      },
    ]);
    expect(
      updateCalls.some(
        (call) =>
          call.table === documents &&
          call.payload.processingStatus === "completed",
      ),
    ).toBe(true);
  });
});

describe("REST delete handlers: vault storage cleanup", () => {
  const DOC_ID = "b3b7c8e2-1f2a-4c3d-9e4f-5a6b7c8d9e0f";
  const INBOX_ID = "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

  function createAuthedRestApp(
    mountPath: string,
    router: typeof documentsRouter | typeof restInboxRouter,
  ) {
    const app = new Hono<Context>();
    app.use("*", async (c, next) => {
      c.set("db", mockDb as never);
      c.set("teamId", "test-team-id");
      c.set("session", {
        user: {
          id: "test-user-id",
          email: "test@example.com",
          full_name: "Test User",
        },
        teamId: "test-team-id",
      });
      c.set("scopes", ["documents.write", "inbox.write"]);
      await next();
    });
    app.route(mountPath, router);
    return app;
  }

  beforeEach(() => {
    mocks.deleteDocument.mockReset();
    mocks.deleteInbox.mockReset();
    asMock(remove).mockReset();
    asMock(remove).mockResolvedValue({ error: null });
  });

  test("DELETE /documents/:id removes file from vault storage", async () => {
    mocks.deleteDocument.mockResolvedValueOnce({
      id: DOC_ID,
      pathTokens: ["test-team-id", "vault", "statement.pdf"],
    });

    const app = createAuthedRestApp("/documents", documentsRouter);
    const res = await app.request(`/documents/${DOC_ID}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(asMock(remove)).toHaveBeenCalledWith(expect.anything(), {
      bucket: "vault",
      path: ["test-team-id", "vault", "statement.pdf"],
    });
  });

  test("DELETE /inbox/:id removes file from vault storage", async () => {
    mocks.deleteInbox.mockResolvedValueOnce({
      id: INBOX_ID,
      filePath: ["test-team-id", "inbox", "receipt.pdf"],
    });

    const app = createAuthedRestApp("/inbox", restInboxRouter);
    const res = await app.request(`/inbox/${INBOX_ID}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(asMock(remove)).toHaveBeenCalledWith(expect.anything(), {
      bucket: "vault",
      path: ["test-team-id", "inbox", "receipt.pdf"],
    });
  });
});
