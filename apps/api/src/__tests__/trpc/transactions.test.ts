import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createAdminClient } from "@api/services/supabase";
// Import after mocking (mocks are set up via preload)
import { createCallerFactory } from "../../trpc/init";
import { transactionsRouter } from "../../trpc/routers/transactions";
import {
  createMinimalTransactionResponse,
  createTransactionInput,
  createTransactionsListResponse,
  createTransactionWithCategory,
  createValidTransactionResponse,
} from "../factories/transaction";
import { createTestContext } from "../helpers/test-context";
import { asMock, mockDb, mocks } from "../setup";

function createTestContextWithDocUpdateCapture() {
  const updatedDocumentPayloads: Record<string, unknown>[] = [];
  const ctx = createTestContext();
  const dbWithUpdate = {
    ...mockDb,
    update: mock(() => ({
      set: mock((payload: Record<string, unknown>) => {
        updatedDocumentPayloads.push(payload);
        return {
          where: mock(() => ({
            returning: mock(async () => [{ id: "doc-1" }]),
          })),
        };
      }),
    })),
    usePrimaryOnly: (): unknown => dbWithUpdate,
  };
  ctx.db = dbWithUpdate;
  return { ctx, updatedDocumentPayloads };
}

// Create a test caller
const createCaller = createCallerFactory(transactionsRouter);

describe("tRPC: transactions.get", () => {
  beforeEach(() => {
    mocks.getTransactions.mockReset();
    mocks.getTransactions.mockImplementation(() =>
      createTransactionsListResponse(),
    );
  });

  test("returns transactions list", async () => {
    mocks.getTransactions.mockImplementation(() =>
      createTransactionsListResponse([createValidTransactionResponse()]),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.get({});

    expect(result.data).toHaveLength(1);
    expect(result.meta.hasNextPage).toBe(false);
  });

  test("handles minimal transaction data", async () => {
    mocks.getTransactions.mockImplementation(() =>
      createTransactionsListResponse([createMinimalTransactionResponse()]),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.get({});

    expect(result.data[0]!.category).toBeNull();
  });

  test("handles empty list", async () => {
    mocks.getTransactions.mockImplementation(() =>
      createTransactionsListResponse([]),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.get({});

    expect(result.data).toHaveLength(0);
  });

  test("filters by type", async () => {
    mocks.getTransactions.mockImplementation(() =>
      createTransactionsListResponse([]),
    );

    const caller = createCaller(createTestContext());
    await caller.get({ type: "expense" });

    expect(mocks.getTransactions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: "expense", teamId: "test-team-id" }),
    );
  });

  test("handles pagination parameters", async () => {
    mocks.getTransactions.mockImplementation(() =>
      createTransactionsListResponse([createValidTransactionResponse()], {
        cursor: "next-cursor",
        hasNextPage: true,
      }),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.get({ pageSize: 10 });

    expect(result.meta.hasNextPage).toBe(true);
    expect(result.meta.cursor).toBe("next-cursor");
  });

  test("handles transactions with category", async () => {
    mocks.getTransactions.mockImplementation(() =>
      createTransactionsListResponse([createTransactionWithCategory()]),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.get({});

    expect(result.data[0]!.category).toBeDefined();
    expect(result.data[0]!.category?.name).toBe("Office Supplies");
  });
});

describe("tRPC: transactions.getById", () => {
  beforeEach(() => {
    mocks.getTransactionById.mockReset();
  });

  test("returns single transaction", async () => {
    mocks.getTransactionById.mockImplementation(() =>
      createValidTransactionResponse(),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.getById({
      id: "b3b7c8e2-1f2a-4c3d-9e4f-5a6b7c8d9e0f",
    });

    expect(result?.id).toBe("b3b7c8e2-1f2a-4c3d-9e4f-5a6b7c8d9e0f");
  });

  test("returns null for non-existent transaction", async () => {
    mocks.getTransactionById.mockImplementation(() => null);

    const caller = createCaller(createTestContext());
    const result = await caller.getById({
      id: "c4c8d9e3-2f3b-5d4e-9f5a-6b7c8d9e0f1a",
    });

    expect(result).toBeNull();
  });

  test("passes correct parameters to DB query", async () => {
    mocks.getTransactionById.mockImplementation(() =>
      createValidTransactionResponse(),
    );

    const caller = createCaller(createTestContext());
    await caller.getById({ id: "d5d9e0f4-3a4c-6e5f-af6b-7c8d9e0f1a2b" });

    expect(mocks.getTransactionById).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: "d5d9e0f4-3a4c-6e5f-af6b-7c8d9e0f1a2b",
        teamId: "test-team-id",
      }),
    );
  });
});

describe("tRPC: transactions.create", () => {
  beforeEach(() => {
    mocks.createTransaction.mockReset();
    mocks.createTransaction.mockImplementation(() =>
      createValidTransactionResponse(),
    );
  });

  test("creates transaction with valid data", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.create(createTransactionInput());

    expect(result).toBeDefined();
    expect(result?.id).toBe("b3b7c8e2-1f2a-4c3d-9e4f-5a6b7c8d9e0f");
  });

  test("passes teamId to DB query", async () => {
    const caller = createCaller(createTestContext());
    await caller.create(createTransactionInput());

    expect(mocks.createTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        teamId: "test-team-id",
      }),
    );
  });
});

describe("tRPC: transactions.update", () => {
  beforeEach(() => {
    mocks.updateTransaction.mockReset();
    mocks.updateTransaction.mockImplementation(() =>
      createValidTransactionResponse(),
    );
  });

  test("updates transaction successfully", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.update({
      id: "b3b7c8e2-1f2a-4c3d-9e4f-5a6b7c8d9e0f",
      name: "Updated Name",
    });

    expect(result).toBeDefined();
  });

  test("updates transaction status", async () => {
    mocks.updateTransaction.mockImplementation(() =>
      createValidTransactionResponse({ status: "archived" }),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.update({
      id: "b3b7c8e2-1f2a-4c3d-9e4f-5a6b7c8d9e0f",
      status: "archived",
    });

    expect(result?.status).toBe("archived");
  });

  test("passes userId to DB query", async () => {
    const caller = createCaller(createTestContext());
    await caller.update({
      id: "e6e0f1a5-4b5d-7f6a-ba7c-8d9e0f1a2b3c",
      name: "Updated",
    });

    expect(mocks.updateTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: "test-user-id",
        teamId: "test-team-id",
      }),
    );
  });
});

describe("tRPC: transactions.updateMany", () => {
  beforeEach(() => {
    mocks.updateTransactions.mockReset();
    mocks.updateTransactions.mockImplementation(() => ({
      data: [createValidTransactionResponse()],
      meta: {},
    }));
  });

  test("updates multiple transactions", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.updateMany({
      ids: ["id-1", "id-2"],
      status: "completed",
    });

    expect(result).toBeDefined();
  });

  test("passes all IDs to DB query", async () => {
    const caller = createCaller(createTestContext());
    await caller.updateMany({
      ids: ["id-1", "id-2", "id-3"],
      categorySlug: "office",
    });

    expect(mocks.updateTransactions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        ids: ["id-1", "id-2", "id-3"],
        categorySlug: "office",
      }),
    );
  });
});

describe("tRPC: transactions.deleteMany", () => {
  beforeEach(() => {
    mocks.deleteTransactions.mockReset();
    mocks.deleteTransactions.mockImplementation(() => [
      { id: "a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c" },
      { id: "b2b3c4d5-6e7f-4a9b-8c1d-2e3f4a5b6c7d" },
    ]);
  });

  test("deletes multiple transactions", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.deleteMany([
      "a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c",
      "b2b3c4d5-6e7f-4a9b-8c1d-2e3f4a5b6c7d",
    ]);

    expect(result).toHaveLength(2);
  });

  test("passes teamId to DB query", async () => {
    const caller = createCaller(createTestContext());
    await caller.deleteMany(["c3c4d5e6-7f8a-4b0c-9d2e-3f4a5b6c7d8e"]);

    expect(mocks.deleteTransactions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        teamId: "test-team-id",
      }),
    );
  });
});

describe("tRPC: transactions.getReviewCount", () => {
  beforeEach(() => {
    mocks.getTransactionsReadyForExportCount.mockReset();
    mocks.getTransactionsReadyForExportCount.mockImplementation(() => 5);
  });

  test("returns review count", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.getReviewCount();

    expect(result).toBe(5);
  });
});

describe("tRPC: transactions.getSimilarTransactions", () => {
  beforeEach(() => {
    mocks.getSimilarTransactions.mockReset();
    mocks.getSimilarTransactions.mockImplementation(() => []);
  });

  test("returns similar transactions", async () => {
    mocks.getSimilarTransactions.mockImplementation(() => [
      createValidTransactionResponse(),
    ]);

    const caller = createCaller(createTestContext());
    const result = await caller.getSimilarTransactions({ name: "Office" });

    expect(result).toHaveLength(1);
  });

  test("passes correct parameters to DB query", async () => {
    const caller = createCaller(createTestContext());
    await caller.getSimilarTransactions({
      name: "Office Supplies",
      categorySlug: "office",
    });

    expect(mocks.getSimilarTransactions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        name: "Office Supplies",
        categorySlug: "office",
        teamId: "test-team-id",
      }),
    );
  });
});

describe("tRPC: transactions.searchTransactionMatch", () => {
  beforeEach(() => {
    mocks.searchTransactionMatch.mockReset();
    mocks.searchTransactionMatch.mockImplementation(() => []);
  });

  test("returns matching transactions", async () => {
    mocks.searchTransactionMatch.mockImplementation(() => [
      { transaction: createValidTransactionResponse(), score: 0.9 },
    ]);

    const caller = createCaller(createTestContext());
    const result = await caller.searchTransactionMatch({ query: "office" });

    expect(result).toHaveLength(1);
  });
});

describe("tRPC: transactions.moveToReview", () => {
  beforeEach(() => {
    mocks.moveTransactionToReview.mockReset();
    mocks.moveTransactionToReview.mockImplementation(() => ({}));
  });

  test("moves transaction to review", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.moveToReview({
      transactionId: "b3b7c8e2-1f2a-4c3d-9e4f-5a6b7c8d9e0f",
    });

    expect(result.success).toBe(true);
  });

  test("passes correct parameters to DB query", async () => {
    const caller = createCaller(createTestContext());
    await caller.moveToReview({
      transactionId: "f7f1a2b6-5c6e-4a7b-8b8d-9e0f1a2b3c4d",
    });

    expect(mocks.moveTransactionToReview).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        transactionId: "f7f1a2b6-5c6e-4a7b-8b8d-9e0f1a2b3c4d",
        teamId: "test-team-id",
      }),
    );
  });
});

describe("tRPC: transactions.export", () => {
  const sampleRow = {
    id: "a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c",
    date: "2026-01-15",
    name: "Coffee",
    description: null,
    amount: -5.5,
    currency: "USD",
    base_amount: -5.5,
    base_currency: "USD",
    category: { name: "Meals" },
    bank_account: { name: "Checking" },
    counterparty_name: "Cafe",
    tax_type: null,
    tax_rate: null,
    tax_amount: null,
    status: "posted",
    note: null,
  };

  beforeEach(() => {
    mocks.getTransactionsByIds.mockReset();
    mocks.markTransactionsAsExported.mockReset();
    mocks.resendEmailsSend.mockReset();
    mocks.getTransactionsByIds.mockImplementation(() =>
      Promise.resolve([sampleRow]),
    );
    mocks.markTransactionsAsExported.mockImplementation(() =>
      Promise.resolve(),
    );
    mocks.resendEmailsSend.mockImplementation(() =>
      Promise.resolve({ data: { id: "email-1" }, error: null }),
    );
  });

  test("exports transactions inline as CSV and marks exported + Vault document completed", async () => {
    const { ctx, updatedDocumentPayloads } =
      createTestContextWithDocUpdateCapture();
    const caller = createCaller(ctx);
    const id1 = "a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c";
    const id2 = "b2b3c4d5-6e7f-4a9b-8c1d-2e3f4a5b6c7d";
    const result = await caller.export({
      transactionIds: [id1, id2],
    });

    expect(result.status).toBe("completed");
    expect(result.result.totalItems).toBe(1);
    expect(result.result.fileName).toEndWith(".csv");
    expect(result.result.csv).toContain("Coffee");
    expect(mocks.getTransactionsByIds).toHaveBeenCalledWith(expect.anything(), {
      ids: [id1, id2],
      teamId: "test-team-id",
    });
    expect(mocks.markTransactionsAsExported).toHaveBeenCalledWith(
      expect.anything(),
      [id1, id2],
      "test-team-id",
    );
    expect(updatedDocumentPayloads).toHaveLength(1);
    expect(updatedDocumentPayloads[0]).toMatchObject({
      processingStatus: "completed",
      metadata: expect.objectContaining({
        mimetype: "text/csv",
        totalItems: 1,
      }),
    });
  });

  test("honors semicolon delimiter, dateFormat, and locale in CSV export", async () => {
    const caller = createCaller(createTestContext());
    const id1 = "a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c";
    const result = await caller.export({
      transactionIds: [id1],
      dateFormat: "dd/MM/yyyy",
      locale: "de-DE",
      exportSettings: {
        csvDelimiter: ";",
        includeCSV: true,
        includeXLSX: false,
        sendEmail: false,
      },
    });

    expect(result.result.fileName).toEndWith(".csv");
    expect(result.result.csv).toContain("Date;Name;Description;Amount");
    expect(result.result.csv).toContain("15/01/2026;Coffee;;-5,5;USD");
  });

  test("exports real .xlsx when includeXLSX=true and includeCSV=false", async () => {
    let uploadedBuffer: Buffer | undefined;
    let uploadedContentType: string | undefined;

    asMock(createAdminClient).mockImplementationOnce(async () => ({
      storage: {
        from: () => ({
          upload: mock(
            async (
              _path: string,
              body: Buffer,
              opts: { contentType?: string },
            ) => {
              uploadedBuffer = body;
              uploadedContentType = opts.contentType;
              return { data: {}, error: null };
            },
          ),
        }),
      },
    }));

    const caller = createCaller(createTestContext());
    const result = await caller.export({
      transactionIds: ["a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c"],
      exportSettings: {
        csvDelimiter: ",",
        includeCSV: false,
        includeXLSX: true,
        sendEmail: false,
      },
    });

    expect(result.result.fileName).toEndWith(".xlsx");
    expect(result.result.csv).toBeUndefined();
    expect(uploadedContentType).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    // Valid PKZIP/OOXML header
    expect(uploadedBuffer?.subarray(0, 4).toString("hex")).toBe("504b0304");
  });

  test("bundles CSV and XLSX into a .zip archive when both are selected", async () => {
    let uploadedBuffer: Buffer | undefined;
    let uploadedContentType: string | undefined;

    asMock(createAdminClient).mockImplementationOnce(async () => ({
      storage: {
        from: () => ({
          upload: mock(
            async (
              _path: string,
              body: Buffer,
              opts: { contentType?: string },
            ) => {
              uploadedBuffer = body;
              uploadedContentType = opts.contentType;
              return { data: {}, error: null };
            },
          ),
        }),
      },
    }));

    const caller = createCaller(createTestContext());
    const result = await caller.export({
      transactionIds: ["a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c"],
      exportSettings: {
        csvDelimiter: ",",
        includeCSV: true,
        includeXLSX: true,
        sendEmail: false,
      },
    });

    expect(result.result.fileName).toEndWith(".zip");
    expect(uploadedContentType).toBe("application/zip");
    expect(uploadedBuffer?.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(uploadedBuffer?.includes(Buffer.from("transactions.csv"))).toBe(
      true,
    );
    expect(uploadedBuffer?.includes(Buffer.from("transactions.xlsx"))).toBe(
      true,
    );
  });

  test("emails accountant (and CCs user when sendCopyToMe=true) via Resend", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.export({
      transactionIds: ["a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c"],
      exportSettings: {
        csvDelimiter: ",",
        includeCSV: true,
        includeXLSX: false,
        sendEmail: true,
        sendCopyToMe: true,
        accountantEmail: "accountant@example.com",
      },
    });

    expect(result.result.emailSent).toBe(true);
    expect(mocks.resendEmailsSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ["accountant@example.com"],
        cc: ["test@example.com"],
        attachments: expect.arrayContaining([
          expect.objectContaining({
            filename: result.result.fileName,
          }),
        ]),
      }),
    );
  });

  test("fails cleanly before upload/marking exported when Resend is unconfigured", async () => {
    const originalFrom = process.env.RESEND_FROM_EMAIL;
    process.env.RESEND_FROM_EMAIL = "";

    try {
      const caller = createCaller(createTestContext());
      await expect(
        caller.export({
          transactionIds: ["a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c"],
          exportSettings: {
            csvDelimiter: ",",
            includeCSV: true,
            includeXLSX: false,
            sendEmail: true,
            accountantEmail: "accountant@example.com",
          },
        }),
      ).rejects.toThrow("RESEND_FROM_EMAIL");

      expect(mocks.markTransactionsAsExported).not.toHaveBeenCalled();
    } finally {
      process.env.RESEND_FROM_EMAIL = originalFrom;
    }
  });

  test("throws BEFORE marking transactions exported when storage upload returns error", async () => {
    asMock(createAdminClient).mockImplementationOnce(async () => ({
      storage: {
        from: () => ({
          upload: mock(async () => ({
            data: null,
            error: { message: "Storage quota exceeded" },
          })),
        }),
      },
    }));

    const caller = createCaller(createTestContext());
    await expect(
      caller.export({
        transactionIds: ["a1a2b3c4-5d6e-4f8a-9b0c-1d2e3f4a5b6c"],
      }),
    ).rejects.toThrow("Storage quota exceeded");

    expect(mocks.markTransactionsAsExported).not.toHaveBeenCalled();
  });
});

describe("tRPC: transactions.import", () => {
  const bankAccountId = "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

  beforeEach(() => {
    mocks.getBankAccountById.mockReset();
    mocks.updateBankAccount.mockReset();
    mocks.upsertTransactions.mockReset();

    mocks.getBankAccountById.mockImplementation(() =>
      Promise.resolve({ id: bankAccountId, manual: true, currency: "USD" }),
    );
    mocks.updateBankAccount.mockImplementation(() => Promise.resolve({}));
    mocks.upsertTransactions.mockImplementation(
      (_db: unknown, params: { transactions: unknown[] }) =>
        Promise.resolve(params.transactions),
    );
  });

  test("imports semicolon CSV, preserves identical same-day charges, derives latest balance across all rows, and marks Vault document completed", async () => {
    const csvContent = [
      " Date ; Description ; Amount ; Balance ",
      "2026-01-01;Coffee;-4.50;1000.00",
      "2026-01-01;Coffee;-4.50;995.50",
      "2026-01-02;Groceries;-120.00;875.50",
      "2026-01-03;Salary;5000.00;5875.50",
      "2026-01-04;Rent;-1500.00;4375.50",
    ].join("\n");

    asMock(createAdminClient).mockImplementationOnce(async () => ({
      storage: {
        from: () => ({
          download: mock(async () => ({
            data: new Blob([csvContent], { type: "text/csv" }),
            error: null,
          })),
        }),
      },
    }));

    const { ctx, updatedDocumentPayloads } =
      createTestContextWithDocUpdateCapture();
    const caller = createCaller(ctx);
    const result = await caller.import({
      filePath: ["test-team-id", "imports", "statement.csv"],
      bankAccountId,
      currency: "USD",
      inverted: false,
      mappings: {
        date: "Date",
        description: "Description",
        amount: "Amount",
        balance: "Balance",
      },
    });

    expect(result.status).toBe("completed");
    expect(result.importedCount).toBe(5);
    expect(result.invalidCount).toBe(0);

    // Balance derived from row 5 (2026-01-04 -> 4375.50), NOT row 3!
    expect(mocks.updateBankAccount).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: bankAccountId,
        currency: "USD",
        balance: 4375.5,
      }),
    );

    // Identical same-day Coffee charges got distinct internalIds and exact parsed amounts
    const upsertCall = mocks.upsertTransactions.mock.calls[0] as [
      unknown,
      { transactions: Array<{ internalId: string; amount: number }> },
    ];
    const upserted = upsertCall[1].transactions;
    expect(upserted).toHaveLength(5);
    expect(upserted[0]!.internalId).not.toBe(upserted[1]!.internalId);
    expect(upserted[0]!.amount).toBe(-4.5);
    expect(upserted[3]!.amount).toBe(5000);
    expect(upserted[4]!.amount).toBe(-1500);

    // Import CSV marked completed in Vault
    expect(updatedDocumentPayloads).toHaveLength(1);
    expect(updatedDocumentPayloads[0]).toMatchObject({
      title: "statement.csv",
      processingStatus: "completed",
      metadata: expect.objectContaining({
        mimetype: "text/csv",
      }),
    });
  });
});
