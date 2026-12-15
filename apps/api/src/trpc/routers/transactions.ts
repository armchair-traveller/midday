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
import { getResendClient } from "@api/services/resend";
import { createAdminClient } from "@api/services/supabase";
import { createTRPCRouter, protectedProcedure } from "@api/trpc/init";
import {
  type CsvDelimiter,
  normalizeCsvDelimiter,
  parseCsvObjects,
  serializeCsv,
} from "@api/utils/csv";
import { createZipArchive, generateXlsx } from "@api/utils/xlsx";
import { utc } from "@date-fns/utc";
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
  updateDocumentByFileName,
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
import {
  deriveLatestBalanceFromTransactions,
  transformTransactions,
} from "@midday/import/transform";
import { validateTransactions } from "@midday/import/validate";
import { createLoggerWithContext } from "@midday/logger";
import { formatFromAddress } from "@midday/notifications";
import { TRPCError } from "@trpc/server";
import { format } from "date-fns";

const logger = createLoggerWithContext("trpc:transactions");
const IMPORT_BATCH_SIZE = 500;

function formatExportDate(isoDate: string, dateFormat?: string): string {
  if (!dateFormat?.trim()) {
    return isoDate;
  }
  try {
    return format(utc(isoDate), dateFormat.trim());
  } catch {
    return isoDate;
  }
}

function localeUsesDecimalComma(locale?: string): boolean {
  if (!locale?.trim()) {
    return false;
  }
  try {
    const decimalPart = new Intl.NumberFormat(locale)
      .formatToParts(1.1)
      .find((part) => part.type === "decimal");
    return decimalPart?.value === ",";
  } catch {
    return false;
  }
}

function formatExportCsvNumber(
  value: number | null | undefined,
  locale: string | undefined,
  delimiter: CsvDelimiter,
): number | string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "";
  }
  if (delimiter !== "," && locale && localeUsesDecimalComma(locale)) {
    try {
      return new Intl.NumberFormat(locale, {
        useGrouping: false,
        maximumFractionDigits: 6,
      }).format(value);
    } catch {
      return value;
    }
  }
  return value;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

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
    .mutation(async ({ input, ctx: { db, teamId, session } }) => {
      if (!teamId) {
        throw new Error("Team not found");
      }

      const includeCSV = input.exportSettings?.includeCSV ?? true;
      const includeXLSX = input.exportSettings?.includeXLSX ?? false;
      const delimiter = normalizeCsvDelimiter(
        input.exportSettings?.csvDelimiter,
      );
      const sendEmail = input.exportSettings?.sendEmail ?? false;
      const sendCopyToMe = input.exportSettings?.sendCopyToMe ?? false;
      const accountantEmail = input.exportSettings?.accountantEmail?.trim();

      if (!includeCSV && !includeXLSX) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Please select at least one export format (CSV or XLSX).",
        });
      }

      const resend = sendEmail ? getResendClient() : null;
      const resendFromEmail = process.env.RESEND_FROM_EMAIL?.trim();
      if (sendEmail) {
        if (!accountantEmail) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Accountant email address is required when sending email.",
          });
        }
        if (!resend || !resendFromEmail) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message:
              "Email sending is not configured. Set RESEND_API_KEY and RESEND_FROM_EMAIL to email exports.",
          });
        }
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
        formatExportDate(row.date, input.dateFormat),
        row.name,
        row.description ?? "",
        formatExportCsvNumber(row.amount, input.locale, delimiter),
        row.currency,
        formatExportCsvNumber(row.base_amount, input.locale, delimiter),
        row.base_currency ?? "",
        row.category?.name ?? "",
        row.bank_account?.name ?? "",
        row.counterparty_name ?? "",
        row.tax_type ?? "",
        formatExportCsvNumber(row.tax_rate, input.locale, delimiter),
        formatExportCsvNumber(row.tax_amount, input.locale, delimiter),
        row.status ?? "",
        row.note ?? "",
      ]);

      const xlsxRows = rows.map((row) => [
        formatExportDate(row.date, input.dateFormat),
        row.name,
        row.description ?? "",
        row.amount,
        row.currency,
        row.base_amount ?? null,
        row.base_currency ?? "",
        row.category?.name ?? "",
        row.bank_account?.name ?? "",
        row.counterparty_name ?? "",
        row.tax_type ?? "",
        row.tax_rate ?? null,
        row.tax_amount ?? null,
        row.status ?? "",
        row.note ?? "",
      ]);

      const timestamp = Date.now();
      const csvContent = includeCSV
        ? serializeCsv(headers, csvRows, delimiter)
        : undefined;
      const xlsxBuffer = includeXLSX
        ? generateXlsx([
            {
              name: "Transactions",
              headers,
              rows: xlsxRows,
            },
          ])
        : undefined;

      let fileName: string;
      let contentType: string;
      let baseMimeType: string;
      let fileBuffer: Buffer;

      if (includeCSV && includeXLSX) {
        fileName = `transactions-${timestamp}.zip`;
        contentType = "application/zip";
        baseMimeType = "application/zip";
        fileBuffer = createZipArchive([
          {
            name: "transactions.csv",
            data: Buffer.from(csvContent!, "utf-8"),
          },
          {
            name: "transactions.xlsx",
            data: xlsxBuffer!,
          },
        ]);
      } else if (includeXLSX) {
        fileName = `transactions-${timestamp}.xlsx`;
        contentType =
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        baseMimeType = contentType;
        fileBuffer = xlsxBuffer!;
      } else {
        fileName = `transactions-${timestamp}.csv`;
        contentType = "text/csv; charset=utf-8";
        baseMimeType = "text/csv";
        fileBuffer = Buffer.from(csvContent!, "utf-8");
      }

      const fullPath = `${teamId}/exports/${fileName}`;

      const supabase = await createAdminClient();
      if (!supabase?.storage?.from) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Vault storage is unavailable.",
        });
      }

      const { error: uploadError } = await supabase.storage
        .from("vault")
        .upload(fullPath, fileBuffer, {
          contentType,
          upsert: true,
        });

      if (uploadError) {
        logger.error("Failed to upload exported transactions to storage", {
          teamId,
          fullPath,
          error: uploadError.message,
        });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `Failed to upload export file: ${uploadError.message}`,
        });
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      const countLabel = `${rows.length} transaction${rows.length === 1 ? "" : "s"}`;

      try {
        await updateDocumentByFileName(db, {
          fileName: fullPath,
          teamId,
          title: `Transactions Export (${todayIso})`,
          summary: `Exported ${countLabel} as ${fileName}.`,
          date: todayIso,
          processingStatus: "completed",
          metadata: {
            size: fileBuffer.byteLength,
            mimetype: baseMimeType,
            contentType: baseMimeType,
            totalItems: rows.length,
          },
        });
      } catch (error) {
        logger.warn("Failed to mark exported document as completed in Vault", {
          teamId,
          fullPath,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      if (sendEmail && resend && accountantEmail) {
        const userEmail = session.user.email?.trim();
        const cc =
          sendCopyToMe &&
          userEmail &&
          userEmail.toLowerCase() !== accountantEmail.toLowerCase()
            ? [userEmail]
            : undefined;

        const subject = `Transactions Export (${countLabel})`;
        const safeFileName = escapeHtml(fileName);

        try {
          const emailResponse = await resend.emails.send({
            from: formatFromAddress("Midday"),
            to: [accountantEmail],
            ...(cc ? { cc } : {}),
            subject,
            text: `Attached is the transactions export (${countLabel}) generated on ${todayIso}: ${fileName}.`,
            html: `<p>Attached is the transactions export (<strong>${countLabel}</strong>) generated on ${todayIso}.</p><p>File: <code>${safeFileName}</code></p>`,
            attachments: [
              {
                filename: fileName,
                content: fileBuffer,
                contentType: baseMimeType,
              },
            ],
          });

          if (
            emailResponse &&
            typeof emailResponse === "object" &&
            "error" in emailResponse &&
            emailResponse.error
          ) {
            throw new Error(
              emailResponse.error.message || "Resend rejected the email.",
            );
          }
        } catch (error) {
          logger.error("Failed to send transactions export email", {
            teamId,
            fullPath,
            accountantEmail,
            error: error instanceof Error ? error.message : String(error),
          });
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: `Export saved to Vault, but failed to email ${accountantEmail}: ${
              error instanceof Error ? error.message : "Unknown email error"
            }`,
          });
        }
      }

      if (input.transactionIds.length > 0) {
        await markTransactionsAsExported(db, input.transactionIds, teamId);
      }

      return {
        id: `export-${timestamp}`,
        status: "completed" as const,
        result: {
          filePath: [teamId, "exports", fileName],
          fullPath,
          fileName,
          totalItems: rows.length,
          ...(csvContent !== undefined ? { csv: csvContent } : {}),
          emailSent: sendEmail,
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
      const baseFileName =
        input.filePath[input.filePath.length - 1] ?? "import.csv";
      const todayIso = new Date().toISOString().slice(0, 10);

      const markImportDocumentCompleted = async (importedCount: number) => {
        try {
          await updateDocumentByFileName(db, {
            fileName: storagePath,
            teamId,
            title: baseFileName,
            summary: `CSV transaction import (${importedCount} imported).`,
            date: todayIso,
            processingStatus: "completed",
            metadata: {
              size: Buffer.byteLength(content, "utf-8"),
              mimetype: "text/csv",
              contentType: "text/csv",
            },
          });
        } catch (error) {
          logger.warn("Failed to mark import CSV as completed in Vault", {
            teamId,
            storagePath,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      };

      if (!content.trim()) {
        if (account.manual) {
          const fallbackBalance = input.currentBalance
            ? formatAmountValue({ amount: input.currentBalance })
            : undefined;
          await updateBankAccount(db, {
            id: input.bankAccountId,
            teamId,
            currency: input.currency,
            balance:
              fallbackBalance !== undefined && Number.isFinite(fallbackBalance)
                ? fallbackBalance
                : undefined,
          });
        }

        await markImportDocumentCompleted(0);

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

      if (account.manual) {
        const hasBalanceMapping =
          typeof input.mappings.balance === "string" &&
          input.mappings.balance.trim().length > 0 &&
          input.mappings.balance.trim() !== "None";

        const serverDerivedBalance = hasBalanceMapping
          ? deriveLatestBalanceFromTransactions(mapped)
          : undefined;

        const fallbackBalance =
          serverDerivedBalance === undefined && input.currentBalance
            ? formatAmountValue({ amount: input.currentBalance })
            : undefined;

        const resolvedBalance =
          serverDerivedBalance !== undefined
            ? serverDerivedBalance
            : fallbackBalance !== undefined && Number.isFinite(fallbackBalance)
              ? fallbackBalance
              : undefined;

        await updateBankAccount(db, {
          id: input.bankAccountId,
          teamId,
          currency: input.currency,
          balance: resolvedBalance,
        });
      }

      const transformed = transformTransactions(mapped, input.inverted);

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

      await markImportDocumentCompleted(importedCount);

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
