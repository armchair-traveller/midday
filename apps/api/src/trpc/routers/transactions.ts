import {
  createTransactionSchema,
  deleteTransactionsSchema,
  exportTransactionsSchema,
  generateCsvMappingResponseSchema,
  generateCsvMappingSchema,
  getSimilarTransactionsSchema,
  getTransactionByIdSchema,
  getTransactionsSchema,
  importTransactionsSchema,
  moveToReviewSchema,
  searchTransactionMatchSchema,
  updateTransactionSchema,
  updateTransactionsSchema,
} from "@api/schemas/transactions";
import { createAdminClient } from "@api/services/supabase";
import { createTRPCRouter, protectedProcedure } from "@api/trpc/init";
import { parseCsvObjects, serializeCsv } from "@api/utils/csv";
import { generateStructuredObject, isAIConfigured } from "@midday/ai";
import {
  createTransaction,
  deleteTransactions,
  getBankAccountById,
  getSimilarTransactions,
  getTransactionById,
  getTransactions,
  getTransactionsByIds,
  getTransactionsReadyForExportCount,
  markTransactionsAsExported,
  moveTransactionToReview,
  searchTransactionMatch,
  updateBankAccount,
  updateTransaction,
  updateTransactions,
  upsertTransactions,
} from "@midday/db/queries";
import {
  buildCsvMappingPrompt,
  compactSampleRows,
  formatAmountValue,
  selectPromptColumns,
} from "@midday/import";
import { mapTransactions } from "@midday/import/mappings";
import { transform } from "@midday/import/transform";
import { validateTransactions } from "@midday/import/validate";
import { createLoggerWithContext } from "@midday/logger";
import { TRPCError } from "@trpc/server";

const logger = createLoggerWithContext("trpc:transactions");
const IMPORT_BATCH_SIZE = 500;

const csvMappingInFlight = new Map<
  string,
  Promise<{
    date?: string;
    description?: string;
    counterparty?: string;
    amount?: string;
    balance?: string;
    currency?: string;
  }>
>();

export const transactionsRouter = createTRPCRouter({
  get: protectedProcedure
    .input(getTransactionsSchema)
    .query(async ({ input, ctx: { db, teamId } }) => {
      return getTransactions(db, {
        ...input,
        exported: input.exported ?? undefined,
        fulfilled: input.fulfilled ?? undefined,
        teamId: teamId!,
      });
    }),

  getById: protectedProcedure
    .input(getTransactionByIdSchema)
    .query(async ({ input, ctx: { db, teamId } }) => {
      return getTransactionById(db, {
        id: input.id,
        teamId: teamId!,
      });
    }),

  deleteMany: protectedProcedure
    .input(deleteTransactionsSchema)
    .mutation(async ({ input, ctx: { db, teamId } }) => {
      return deleteTransactions(db, { ids: input, teamId: teamId! });
    }),

  getReviewCount: protectedProcedure.query(async ({ ctx: { db, teamId } }) => {
    return getTransactionsReadyForExportCount(db, teamId!);
  }),

  update: protectedProcedure
    .input(updateTransactionSchema)
    .mutation(async ({ input, ctx: { db, teamId, session } }) => {
      return updateTransaction(db, {
        ...input,
        userId: session.user.id,
        teamId: teamId!,
      });
    }),

  updateMany: protectedProcedure
    .input(updateTransactionsSchema)
    .mutation(async ({ input, ctx: { db, teamId, session } }) => {
      return updateTransactions(db, {
        ...input,
        userId: session.user.id,
        teamId: teamId!,
      });
    }),

  getSimilarTransactions: protectedProcedure
    .input(getSimilarTransactionsSchema)
    .query(async ({ input, ctx: { db, teamId } }) => {
      return getSimilarTransactions(db, {
        name: input.name,
        categorySlug: input.categorySlug,
        frequency: input.frequency,
        teamId: teamId!,
        transactionId: input.transactionId,
      });
    }),

  searchTransactionMatch: protectedProcedure
    .input(searchTransactionMatchSchema)
    .query(async ({ input, ctx: { db, teamId } }) => {
      return searchTransactionMatch(db, {
        query: input.query,
        teamId: teamId!,
        inboxId: input.inboxId,
        maxResults: input.maxResults,
        minConfidenceScore: input.minConfidenceScore,
        includeAlreadyMatched: input.includeAlreadyMatched,
      });
    }),

  create: protectedProcedure
    .input(createTransactionSchema)
    .mutation(async ({ input, ctx: { db, teamId } }) => {
      return createTransaction(db, {
        ...input,
        teamId: teamId!,
      });
    }),

  export: protectedProcedure
    .input(exportTransactionsSchema)
    .mutation(async ({ input, ctx: { db, teamId } }) => {
      if (!teamId) {
        throw new Error("Team not found");
      }

      const rows = await getTransactionsByIds(db, {
        ids: input.transactionIds,
        teamId,
      });

      const headers = [
        "Date",
        "Name",
        "Description",
        "Amount",
        "Currency",
        "Base Amount",
        "Base Currency",
        "Category",
        "Bank Account",
        "Counterparty",
        "Tax Type",
        "Tax Rate",
        "Tax Amount",
        "Status",
        "Note",
      ];

      const csvRows = rows.map((row) => [
        row.date,
        row.name,
        row.description ?? "",
        row.amount,
        row.currency,
        row.base_amount ?? "",
        row.base_currency ?? "",
        row.category?.name ?? "",
        row.bank_account?.name ?? "",
        row.counterparty_name ?? "",
        row.tax_type ?? "",
        row.tax_rate ?? "",
        row.tax_amount ?? "",
        row.status ?? "",
        row.note ?? "",
      ]);

      const csvContent = serializeCsv(headers, csvRows);
      const fileName = `transactions-${Date.now()}.csv`;
      const fullPath = `${teamId}/exports/${fileName}`;

      try {
        const supabase = await createAdminClient();
        if (supabase?.storage?.from) {
          await supabase.storage
            .from("vault")
            .upload(fullPath, Buffer.from(csvContent, "utf-8"), {
              contentType: "text/csv; charset=utf-8",
              upsert: true,
            });
        }
      } catch (error) {
        logger.warn("Failed to upload exported CSV to storage", {
          teamId,
          fullPath,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      if (input.transactionIds.length > 0) {
        await markTransactionsAsExported(db, input.transactionIds, teamId);
      }

      return {
        id: `export-${Date.now()}`,
        status: "completed" as const,
        result: {
          filePath: [teamId, "exports", fileName],
          fullPath,
          fileName,
          totalItems: rows.length,
          csv: csvContent,
        },
      };
    }),

  import: protectedProcedure
    .input(importTransactionsSchema)
    .mutation(async ({ input, ctx: { db, teamId } }) => {
      if (!teamId) {
        throw new Error("Team not found");
      }

      const account = await getBankAccountById(db, {
        id: input.bankAccountId,
        teamId,
      });

      if (!account) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Bank account not found",
        });
      }

      if (account.manual) {
        const parsedBalance = input.currentBalance
          ? formatAmountValue({ amount: input.currentBalance })
          : null;

        const balance =
          parsedBalance !== null && Number.isFinite(parsedBalance)
            ? parsedBalance
            : null;

        await updateBankAccount(db, {
          id: input.bankAccountId,
          teamId,
          currency: input.currency,
          balance: balance ?? undefined,
        });
      }

      if (!input.filePath?.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "File path is required",
        });
      }

      const supabase = await createAdminClient();
      const storagePath = input.filePath.join("/");
      const { data: fileData, error: downloadError } = await supabase.storage
        .from("vault")
        .download(storagePath);

      if (downloadError || !fileData) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `Failed to download import file: ${downloadError?.message ?? storagePath}`,
        });
      }

      const content = await fileData.text();
      if (!content.trim()) {
        return {
          id: `import-${Date.now()}`,
          status: "completed" as const,
          importedCount: 0,
          skippedCount: 0,
          invalidCount: 0,
        };
      }

      const parsedRows = parseCsvObjects(content);
      const mapped = mapTransactions(
        parsedRows,
        input.mappings,
        input.currency,
        teamId,
        input.bankAccountId,
      );

      const transformed = mapped.map((transaction) =>
        transform({ transaction, inverted: input.inverted }),
      );

      const { validTransactions, invalidTransactions } = validateTransactions(
        transformed as unknown as Parameters<typeof validateTransactions>[0],
      );

      let importedCount = 0;

      for (let i = 0; i < validTransactions.length; i += IMPORT_BATCH_SIZE) {
        const batch = validTransactions.slice(i, i + IMPORT_BATCH_SIZE);
        const upsertRows = batch.map((t) => ({
          name: t.name,
          date: t.date,
          amount: t.amount,
          currency: t.currency,
          method: (t.method === "card"
            ? "card_purchase"
            : t.method === "bank"
              ? "transfer"
              : "other") as "other" | "card_purchase" | "transfer",
          internalId: t.internal_id,
          bankAccountId: t.bank_account_id,
          teamId: t.team_id,
          status: t.status,
          manual: t.manual,
          categorySlug: t.category_slug,
          counterpartyName: t.counterparty_name ?? null,
          notified: true,
        }));

        const inserted = await upsertTransactions(db, {
          teamId,
          transactions: upsertRows,
        });

        importedCount += inserted.length;
      }

      const skippedCount = Math.max(
        0,
        validTransactions.length - importedCount,
      );
      const invalidCount = invalidTransactions.length;

      return {
        id: `import-${Date.now()}`,
        status: "completed" as const,
        importedCount,
        skippedCount,
        invalidCount,
      };
    }),

  moveToReview: protectedProcedure
    .input(moveToReviewSchema)
    .mutation(async ({ input, ctx: { db, teamId } }) => {
      if (!teamId) {
        throw new Error("Team not found");
      }

      await moveTransactionToReview(db, {
        transactionId: input.transactionId,
        teamId,
      });

      return { success: true };
    }),

  generateCsvMapping: protectedProcedure
    .input(generateCsvMappingSchema)
    .mutation(async ({ input, ctx: { teamId } }) => {
      if (!isAIConfigured()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Configure an AI API key to use AI CSV column mapping.",
        });
      }

      const requestStartedAt = Date.now();
      const promptColumns = selectPromptColumns(input.fieldColumns);
      const sampleRows = compactSampleRows(input.firstRows, promptColumns);
      const prompt = buildCsvMappingPrompt(promptColumns, sampleRows);
      const requestKey = JSON.stringify({
        teamId,
        columns: promptColumns,
        sampleRows,
      });

      const inFlight = csvMappingInFlight.get(requestKey);
      if (inFlight) {
        return inFlight;
      }

      const mappingPromise = (async () => {
        try {
          const { output } = await generateStructuredObject({
            tier: "fast",
            schema: generateCsvMappingResponseSchema,
            prompt,
          });

          return generateCsvMappingResponseSchema.parse(output);
        } catch (error) {
          logger.error("Error generating CSV mapping", {
            durationMs: Date.now() - requestStartedAt,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          csvMappingInFlight.delete(requestKey);
        }
      })();

      csvMappingInFlight.set(requestKey, mappingPromise);

      return mappingPromise;
    }),
});
