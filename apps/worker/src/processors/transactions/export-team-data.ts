import { writeToString } from "@fast-csv/format";
import {
  getCustomers,
  getDocuments,
  getDocumentTags,
  getInbox,
  getInvoiceRecurringList,
  getInvoices,
  getTags,
  getTeamById,
  getTrackerProjects,
  getTrackerRecordsByRange,
  getTransactions,
  updateDocumentByPath,
} from "@midday/db/queries";
import { createClient } from "@midday/supabase/job";
import { download } from "@midday/supabase/storage";
import { validateStoragePath } from "@midday/utils/storage-path";
import type { Job } from "bullmq";
import { formatISO } from "date-fns";
import type { ExportTeamDataPayload } from "../../schemas/transactions";
import {
  createArchiveEntryPath,
  createTransactionAttachmentArchivePath,
} from "../../utils/archive-entry";
import { InMemoryZipWriter } from "../../utils/create-zip-buffer";
import { getDb } from "../../utils/db";
import { createExportFileIdentity } from "../../utils/export-path";
import { TIMEOUTS, withTimeout } from "../../utils/timeout";
import { BaseProcessor } from "../base";
import { ProcessExportProcessor } from "./process-export";

const TX_BATCH = 100;
const PAGE = 200;

/** Every `getTransactions` UI bucket — required or the query defaults to hiding excluded/archived. */
const FULL_TEAM_EXPORT_TX_STATUSES = [
  "blank",
  "receipt_match",
  "in_review",
  "export_error",
  "exported",
  "excluded",
  "archived",
] as const;

function flattenForCsv(
  rows: Record<string, unknown>[],
): Record<string, string>[] {
  return rows.map((row) => {
    const o: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v === null || v === undefined) {
        o[k] = "";
      } else if (typeof v === "object") {
        o[k] = JSON.stringify(v);
      } else {
        o[k] = String(v);
      }
    }
    return o;
  });
}

async function rowsToCsv(rows: Record<string, unknown>[]): Promise<string> {
  if (rows.length === 0) {
    return "";
  }
  return writeToString(flattenForCsv(rows), { headers: true });
}

export class ExportTeamDataProcessor extends BaseProcessor<ExportTeamDataPayload> {
  async process(job: Job<ExportTeamDataPayload>): Promise<{
    filePath: string;
    fullPath: string;
    fileName: string;
    totalItems: number;
  }> {
    const { teamId, locale, dateFormat } = job.data;
    const resolvedLocale = locale ?? "en";
    const supabase = createClient();
    const db = getDb();

    const { filePath, fileName } = createExportFileIdentity({
      prefix: "team-export",
      jobId: job.id,
    });
    const fullPath = validateStoragePath(
      [teamId, "exports", fileName],
      teamId,
    ).join("/");

    let totalItems = 0;

    await this.updateProgress(job, 2);

    // --- Transactions (CSV + attachments) ---
    const transactionIds: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await getTransactions(db, {
        teamId,
        cursor,
        pageSize: PAGE,
        statuses: [...FULL_TEAM_EXPORT_TX_STATUSES],
      });
      for (const row of page.data) {
        transactionIds.push(row.id);
      }
      cursor = page.meta.hasNextPage ? page.meta.cursor : undefined;
    } while (cursor);

    const processExportProcessor = new ProcessExportProcessor();
    const allRows: unknown[][] = [];
    const allAttachments: Array<{
      id: string;
      name: string;
      blob: Blob | undefined;
    }> = [];

    const txProgressStart = 5;
    const txProgressEnd = 45;
    const txBatches = Math.max(1, Math.ceil(transactionIds.length / TX_BATCH));
    let b = 0;
    for (let i = 0; i < transactionIds.length; i += TX_BATCH) {
      const batch = transactionIds.slice(i, i + TX_BATCH);
      const result = await processExportProcessor.processTransactions({
        ids: batch,
        teamId,
        locale: resolvedLocale,
        dateFormat,
        onProgress: async (p) => {
          const batchBase =
            txProgressStart +
            (b / txBatches) * (txProgressEnd - txProgressStart);
          const sub =
            (p / 100) * ((1 / txBatches) * (txProgressEnd - txProgressStart));
          await this.updateProgress(job, Math.round(batchBase + sub));
        },
      });
      allRows.push(...result.rows);
      allAttachments.push(...result.attachments);
      b++;
    }

    const columns = [
      "ID",
      "Date",
      "Description",
      "Additional info",
      "Amount",
      "Currency",
      "Formatted amount",
      "Base amount",
      "Base currency",
      "Tax type",
      "Tax rate",
      "Tax amount",
      "Base tax amount",
      "From / To",
      "Category",
      "Category description",
      "Tax reporting code",
      "Status",
      "Attachments",
      "Balance",
      "Account",
      "Note",
      "Tags",
    ];
    const idColumnIndex = 0;
    const amountColumnIndex = 4;
    const transactionTypeMap = new Map<string, "expense" | "income">();
    for (const row of allRows) {
      const transactionId = row[idColumnIndex] as string;
      const amount = row[amountColumnIndex] as number;
      transactionTypeMap.set(transactionId, amount < 0 ? "expense" : "income");
    }

    const sortedRows = allRows.sort((a, b) => {
      const dateA = new Date(a[1] as string).getTime();
      const dateB = new Date(b[1] as string).getTime();
      return Number.isNaN(dateA) || Number.isNaN(dateB) ? 0 : dateB - dateA;
    });

    // Build the zip fully in memory before uploading. Streaming the archive
    // directly into Supabase would force `withTimeout(..., FILE_UPLOAD)` to
    // cover the entire data-gathering phase (vault/invoice/inbox downloads,
    // paginated queries, etc.), which easily exceeds the 60s upload budget.
    const archive = new InMemoryZipWriter();

    if (sortedRows.length > 0) {
      const csv = await writeToString(sortedRows, {
        headers: columns,
        delimiter: ",",
      });
      await archive.add("transactions.csv", Buffer.from(csv, "utf-8"));
    } else {
      await archive.add(
        "transactions.csv",
        Buffer.from(`${columns.join(",")}\n`, "utf-8"),
      );
    }
    totalItems += sortedRows.length;

    for (const attachment of allAttachments) {
      if (!attachment.blob) continue;
      let attachmentBuffer: Buffer;
      try {
        attachmentBuffer = Buffer.from(await attachment.blob.arrayBuffer());
      } catch (error) {
        this.logger.warn("Failed to read transaction attachment for export", {
          error,
          attachmentName: attachment.name,
        });
        continue;
      }

      const transactionType =
        transactionTypeMap.get(attachment.id) ?? "expense";
      const attachmentPath = createTransactionAttachmentArchivePath(
        transactionType,
        attachment.id,
        attachment.name,
      );
      await archive.add(attachmentPath, attachmentBuffer);
    }

    await this.updateProgress(job, 48);

    // --- Invoices ---
    const invoiceRows: Record<string, unknown>[] = [];
    let invCursor: string | null | undefined;
    do {
      const page = await getInvoices(db, {
        teamId,
        cursor: invCursor,
        pageSize: PAGE,
      });
      invoiceRows.push(...page.data);
      invCursor = page.meta.hasNextPage
        ? (page.meta.cursor ?? undefined)
        : undefined;
    } while (invCursor);

    await archive.add(
      "invoices.csv",
      Buffer.from(await rowsToCsv(invoiceRows), "utf-8"),
    );
    totalItems += invoiceRows.length;

    for (const inv of invoiceRows) {
      const fp = inv.filePath as string[] | null | undefined;
      const num = inv.invoiceNumber as string | undefined;
      const invoiceId = String(inv.id ?? num);
      if (!fp?.length || !num) continue;
      const storagePath = validateStoragePath(fp, teamId).join("/");
      let invoiceBuffer: Buffer | null = null;
      try {
        const { data } = await download(supabase, {
          bucket: "vault",
          path: storagePath,
        });
        if (data) {
          invoiceBuffer = Buffer.from(await data.arrayBuffer());
        }
      } catch (error) {
        this.logger.warn("Failed to download invoice PDF for export", {
          error,
          invoiceNumber: num,
        });
        continue;
      }

      if (invoiceBuffer) {
        const archivePath = createArchiveEntryPath(
          ["invoices", invoiceId],
          `${num}.pdf`,
          "invoice.pdf",
        );
        await archive.add(archivePath, invoiceBuffer);
      }
    }

    await this.updateProgress(job, 58);

    // --- Invoice recurring ---
    const recurringRows: Record<string, unknown>[] = [];
    let recCursor: string | null | undefined;
    do {
      const page = await getInvoiceRecurringList(db, {
        teamId,
        cursor: recCursor,
        pageSize: PAGE,
      });
      recurringRows.push(...page.data);
      recCursor = page.meta.hasNextPage
        ? (page.meta.cursor ?? undefined)
        : undefined;
    } while (recCursor);
    await archive.add(
      "invoice-recurring.csv",
      Buffer.from(await rowsToCsv(recurringRows), "utf-8"),
    );
    totalItems += recurringRows.length;

    await this.updateProgress(job, 62);

    // --- Customers ---
    const customerRows: Record<string, unknown>[] = [];
    let custCursor: string | null | undefined;
    do {
      const page = await getCustomers(db, {
        teamId,
        cursor: custCursor,
        pageSize: PAGE,
      });
      customerRows.push(...page.data);
      custCursor = page.meta.hasNextPage
        ? (page.meta.cursor ?? undefined)
        : undefined;
    } while (custCursor);
    await archive.add(
      "customers.csv",
      Buffer.from(await rowsToCsv(customerRows), "utf-8"),
    );
    totalItems += customerRows.length;

    await this.updateProgress(job, 66);

    // --- Tracker projects ---
    const projectRows: Record<string, unknown>[] = [];
    let projCursor: string | null | undefined;
    do {
      const page = await getTrackerProjects(db, {
        teamId,
        cursor: projCursor,
        pageSize: PAGE,
      });
      projectRows.push(...page.data);
      projCursor = page.meta.hasNextPage
        ? (page.meta.cursor ?? undefined)
        : undefined;
    } while (projCursor);
    await archive.add(
      "tracker-projects.csv",
      Buffer.from(await rowsToCsv(projectRows), "utf-8"),
    );
    totalItems += projectRows.length;

    await this.updateProgress(job, 70);

    // --- Tracker entries ---
    const trackerRange = await getTrackerRecordsByRange(db, {
      teamId,
      from: "2000-01-01",
      to: formatISO(new Date()),
    });
    const flatTrackerEntries = Object.values(trackerRange.result).flat();
    await archive.add(
      "tracker-entries.csv",
      Buffer.from(
        await rowsToCsv(flatTrackerEntries as Record<string, unknown>[]),
        "utf-8",
      ),
    );
    totalItems += flatTrackerEntries.length;

    await this.updateProgress(job, 74);

    // --- Vault documents ---
    const docMeta: Record<string, unknown>[] = [];
    let docCursor: string | null | undefined;
    do {
      const page = await getDocuments(db, {
        teamId,
        cursor: docCursor,
        pageSize: PAGE,
      });
      for (const doc of page.data) {
        docMeta.push({
          id: doc.id,
          name: doc.name,
          title: doc.title,
          summary: doc.summary,
          date: doc.date,
          metadata: doc.metadata,
          pathTokens: doc.pathTokens,
          processingStatus: doc.processingStatus,
          createdAt: doc.createdAt,
          documentTagAssignments: doc.documentTagAssignments,
        });
        const tokens = doc.pathTokens;
        if (tokens?.length) {
          const validatedTokens = validateStoragePath(tokens, teamId);
          const storagePath = validatedTokens.join("/");
          const archivePath = createArchiveEntryPath(
            ["documents", doc.id],
            validatedTokens.at(-1),
            "document",
          );
          let documentBuffer: Buffer | null = null;
          try {
            const { data } = await download(supabase, {
              bucket: "vault",
              path: storagePath,
            });
            if (data) {
              documentBuffer = Buffer.from(await data.arrayBuffer());
            }
          } catch (error) {
            this.logger.warn("Failed to download vault file for export", {
              error,
              path: storagePath,
            });
            continue;
          }

          if (documentBuffer) {
            await archive.add(archivePath, documentBuffer);
          }
        }
      }
      docCursor = page.meta.hasNextPage
        ? (page.meta.cursor ?? undefined)
        : undefined;
    } while (docCursor);
    await archive.add(
      "documents.csv",
      Buffer.from(await rowsToCsv(docMeta), "utf-8"),
    );
    totalItems += docMeta.length;

    await this.updateProgress(job, 82);

    // --- Inbox (financial + other tab) ---
    const inboxRows: Record<string, unknown>[] = [];
    const seenInboxIds = new Set<string>();
    for (const tab of [undefined, "other" as const]) {
      let inCursor: string | null | undefined;
      do {
        const page = await getInbox(db, {
          teamId,
          cursor: inCursor,
          pageSize: PAGE,
          tab,
        });
        for (const row of page.data) {
          if (seenInboxIds.has(row.id)) continue;
          seenInboxIds.add(row.id);
          inboxRows.push(row);
        }
        inCursor = page.meta.hasNextPage
          ? (page.meta.cursor ?? undefined)
          : undefined;
      } while (inCursor);
    }
    await archive.add(
      "inbox.csv",
      Buffer.from(await rowsToCsv(inboxRows), "utf-8"),
    );
    totalItems += inboxRows.length;

    for (const item of inboxRows) {
      const fp = item.filePath as string[] | null | undefined;
      const fn = (item.fileName as string | null) ?? "file";
      if (!fp?.length) continue;
      const storagePath = validateStoragePath(fp, teamId).join("/");
      const archivePath = createArchiveEntryPath(
        ["inbox", String(item.id)],
        fn,
        "file",
      );
      let inboxBuffer: Buffer | null = null;
      try {
        const { data } = await download(supabase, {
          bucket: "vault",
          path: storagePath,
        });
        if (data) {
          inboxBuffer = Buffer.from(await data.arrayBuffer());
        }
      } catch (error) {
        this.logger.warn("Failed to download inbox file for export", {
          error,
          path: storagePath,
        });
        continue;
      }

      if (inboxBuffer) {
        await archive.add(archivePath, inboxBuffer);
      }
    }

    await this.updateProgress(job, 88);

    // --- Tags + team snapshot ---
    const transactionTags = await getTags(db, { teamId });
    const documentTags = await getDocumentTags(db, teamId);
    await archive.add(
      "tags.json",
      Buffer.from(
        JSON.stringify({ transactionTags, documentTags }, null, 2),
        "utf-8",
      ),
    );

    const team = await getTeamById(db, teamId);
    await archive.add(
      "team.json",
      Buffer.from(JSON.stringify(team, null, 2), "utf-8"),
    );

    await this.updateProgress(job, 92);

    const zipBuffer = await archive.close();

    const { error: uploadError } = await withTimeout(
      supabase.storage.from("vault").upload(fullPath, zipBuffer, {
        // A retry reuses this job's deterministic path, so replacing the same
        // object is idempotent and cannot leave one archive per attempt.
        upsert: true,
        contentType: "application/zip",
      }),
      TIMEOUTS.FILE_UPLOAD,
      `File upload timed out after ${TIMEOUTS.FILE_UPLOAD}ms`,
    );

    if (uploadError) {
      throw new Error(`Failed to upload export file: ${uploadError.message}`);
    }

    await this.updateProgress(job, 96);

    const pathTokens = fullPath.split("/");
    await updateDocumentByPath(db, {
      pathTokens,
      teamId,
      processingStatus: "completed",
    });

    await this.updateProgress(job, 100);

    return {
      filePath,
      fullPath,
      fileName,
      totalItems,
    };
  }
}
