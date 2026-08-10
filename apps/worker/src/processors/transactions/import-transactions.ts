import {
  getBankAccountById,
  updateBankAccount,
  upsertTransactions,
} from "@midday/db/queries";
import { mapTransactions } from "@midday/import/mappings";
import {
  type TransactionFingerprintOccurrences,
  transform,
} from "@midday/import/transform";
import { validateTransactions } from "@midday/import/validate";
import { triggerJob } from "@midday/job-client";
import { createClient } from "@midday/supabase/job";
import { validateStoragePath } from "@midday/utils/storage-path";
import type { Job } from "bullmq";
import { getImportFollowUpJobs } from "../../config/features";
import type { ImportTransactionsPayload } from "../../schemas/transactions";
import { getDb } from "../../utils/db";
import { updateImportSourceDocumentStatus } from "../../utils/import-source-document";
import {
  getLatestImportBalance,
  getManualImportAccountUpdate,
  type ImportBalanceState,
  updateImportBalanceState,
} from "../../utils/manual-import-account";
import { parseCsvChunks } from "../../utils/parse-csv-chunks";
import { processBatch } from "../../utils/process-batch";
import { TIMEOUTS, withTimeout } from "../../utils/timeout";
import { BaseProcessor } from "../base";

const BATCH_SIZE = 500;

/**
 * Imports transactions from CSV files
 * Parses CSV, maps columns, validates, and upserts transactions
 * Then triggers embedding for imported transactions
 */
export class ImportTransactionsProcessor extends BaseProcessor<ImportTransactionsPayload> {
  async process(job: Job<ImportTransactionsPayload>): Promise<{
    importedCount: number;
    skippedCount: number;
    invalidCount: number;
  }> {
    const {
      teamId,
      filePath,
      sourceFileName,
      bankAccountId,
      currency,
      mappings,
      inverted,
    } = job.data;
    const db = getDb();
    const supabase = createClient();
    const followUpJobs = getImportFollowUpJobs();
    const shouldEnrich = followUpJobs.includes("enrich-transactions");

    this.logger.info("Starting import-transactions job", {
      jobId: job.id,
      teamId,
      filePath: filePath?.join("/"),
      bankAccountId,
      currency,
    });

    validateStoragePath(filePath, teamId);

    const account = await getBankAccountById(db, {
      id: bankAccountId,
      teamId,
    });

    if (!account) {
      throw new Error("Bank account not found");
    }

    await updateImportSourceDocumentStatus(
      db,
      { filePath, sourceFileName, teamId },
      "processing",
    );

    await this.updateProgress(job, this.ProgressMilestones.FETCHED);

    // Download file from Supabase storage with timeout
    const { data: fileData } = await withTimeout(
      supabase.storage.from("vault").download(filePath.join("/")),
      TIMEOUTS.FILE_DOWNLOAD,
      `File download timed out after ${TIMEOUTS.FILE_DOWNLOAD}ms`,
    );

    const content = await fileData?.text();

    if (!content) {
      throw new Error("File content is required");
    }

    await this.updateProgress(job, 20, undefined, "analyzing");

    const allTransactionIds: string[] = [];
    const fingerprintOccurrences: TransactionFingerprintOccurrences = new Map();
    let importBalanceState: ImportBalanceState = {};
    let totalAttempted = 0;
    let totalInvalid = 0;

    let processedChunks = 0;
    await parseCsvChunks(content, async (chunk) => {
      const { data } = chunk;

      if (!data?.length) {
        throw new Error("No data in CSV import chunk");
      }

      const mappedTransactions = mapTransactions(
        data,
        mappings,
        currency,
        teamId,
        bankAccountId,
      );
      importBalanceState = updateImportBalanceState(
        mappedTransactions,
        importBalanceState,
        currency,
      );

      const transformedTransactions = mappedTransactions.map((transaction) =>
        transform({ transaction, inverted, fingerprintOccurrences }),
      );

      await this.updateProgress(job, 35, undefined, "transforming");

      const { validTransactions, invalidTransactions } =
        // @ts-expect-error - validateTransactions types may not match exactly
        validateTransactions(transformedTransactions);

      await this.updateProgress(job, 45, undefined, "validating");

      if (invalidTransactions.length > 0) {
        this.logger.error("Invalid transactions", {
          invalidTransactions,
        });
      }

      totalAttempted += validTransactions.length;
      totalInvalid += invalidTransactions.length;

      await this.updateProgress(
        job,
        Math.min(75, 50 + processedChunks * 5),
        undefined,
        "importing",
      );

      const totalImportBatches = Math.max(
        1,
        Math.ceil(validTransactions.length / BATCH_SIZE),
      );
      let completedImportBatches = 0;

      // Upsert transactions using db query function
      const results = await processBatch(
        validTransactions,
        BATCH_SIZE,
        async (batch) => {
          // Transform snake_case to camelCase for Drizzle schema
          // Only include fields that exist in the validated transaction
          const transformedBatch = batch.map((t) => ({
            name: t.name,
            date: t.date,
            method: (t.method === "card"
              ? "card_purchase"
              : t.method === "bank"
                ? "transfer"
                : "other") as "other" | "card_purchase" | "transfer",
            amount: t.amount,
            currency: t.currency,
            teamId: t.team_id,
            bankAccountId: t.bank_account_id ?? null,
            internalId: t.internal_id,
            status: t.status as
              | "pending"
              | "completed"
              | "archived"
              | "posted"
              | "excluded",
            manual: t.manual,
            categorySlug: t.category_slug ?? null,
            // Optional fields that may not exist in imported transactions
            description: null,
            balance: null,
            note: null,
            counterpartyName: t.counterparty_name ?? null,
            merchantName: null,
            assignedId: null,
            internal: false,
            notified: true,
            baseAmount: null,
            baseCurrency: null,
            taxAmount: null,
            taxRate: null,
            taxType: null,
            recurring: false,
            frequency: null,
            // A disabled AI pipeline must not leave imported rows waiting
            // forever for an enrichment job that will never be registered.
            enrichmentCompleted: !shouldEnrich,
          }));

          // Upsert transactions with conflict handling on internalId
          const upserted = await upsertTransactions(db, {
            transactions: transformedBatch,
            teamId,
          });

          completedImportBatches += 1;
          const importingProgress =
            50 + Math.round((completedImportBatches / totalImportBatches) * 25);
          await this.updateProgress(
            job,
            Math.min(75, importingProgress),
            undefined,
            "importing",
          );

          return upserted;
        },
      );

      processedChunks += 1;

      // Collect all transaction IDs
      const batchTransactionIds = results
        .flat()
        .map((tx) => tx.id)
        .filter(Boolean);

      allTransactionIds.push(...batchTransactionIds);
    });

    await this.updateProgress(job, 80, undefined, "finalizing");

    if (allTransactionIds.length > 0) {
      for (const followUpJob of followUpJobs) {
        if (followUpJob === "enrich-transactions") {
          await triggerJob(
            followUpJob,
            {
              transactionIds: allTransactionIds,
              teamId,
            },
            "transactions",
          );
        } else {
          await triggerJob(
            followUpJob,
            {
              teamId,
              newTransactionIds: allTransactionIds,
            },
            "inbox",
          );
        }
      }

      if (followUpJobs.length > 0) {
        await this.updateProgress(job, 90, undefined, "post-processing");
      }
    }

    const latestImportBalance = getLatestImportBalance(importBalanceState);
    const accountUpdate = getManualImportAccountUpdate({
      manual: account.manual === true,
      currency,
      balance: latestImportBalance?.balance,
    });

    if (accountUpdate) {
      await updateBankAccount(db, {
        id: bankAccountId,
        teamId,
        ...accountUpdate,
      });
    }

    await this.updateProgress(job, 100, undefined, "completed");

    await updateImportSourceDocumentStatus(
      db,
      { filePath, sourceFileName, teamId },
      "completed",
    );

    const importedCount = allTransactionIds.length;
    const skippedCount = Math.max(0, totalAttempted - importedCount);

    this.logger.info("Import transactions completed", {
      importedCount,
      skippedCount,
      invalidCount: totalInvalid,
      teamId,
    });

    return { importedCount, skippedCount, invalidCount: totalInvalid };
  }
}
