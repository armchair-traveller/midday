import { createAdminClient } from "@api/services/supabase";
import { serializeCsv } from "@api/utils/csv";
import { buildZipArchive, type ZipEntryInput } from "@api/utils/zip";
import type { Database } from "@midday/db/client";
import {
  bankAccounts,
  customers,
  documents,
  inbox,
  invoices,
  tags,
  teams,
  trackerEntries,
  trackerProjects,
  transactionCategories,
  transactions,
} from "@midday/db/schema";
import { and, asc, desc, eq, isNull, ne, notLike, or } from "drizzle-orm";

export type TeamExportDataset = {
  team: {
    id: string;
    name: string | null;
    email: string | null;
    baseCurrency: string | null;
    countryCode: string | null;
    fiscalYearStartMonth: number | null;
    createdAt: string;
  } | null;
  bankAccounts: Array<{
    id: string;
    name: string | null;
    currency: string | null;
    balance: number | null;
    baseBalance: number | null;
    baseCurrency: string | null;
    type: string | null;
    subtype: string | null;
    manual: boolean | null;
    enabled: boolean;
    createdAt: string;
  }>;
  transactions: Array<{
    id: string;
    date: string;
    name: string;
    description: string | null;
    amount: number;
    currency: string;
    baseAmount: number | null;
    baseCurrency: string | null;
    categorySlug: string | null;
    bankAccountId: string | null;
    status: string | null;
    method: string;
    internal: boolean | null;
    manual: boolean | null;
    recurring: boolean | null;
    frequency: string | null;
    counterpartyName: string | null;
    merchantName: string | null;
    taxAmount: number | null;
    taxRate: number | null;
    taxType: string | null;
    note: string | null;
    createdAt: string;
  }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string | null;
    status: string;
    amount: number | null;
    currency: string | null;
    vat: number | null;
    tax: number | null;
    subtotal: number | null;
    discount: number | null;
    customerId: string | null;
    customerName: string | null;
    issueDate: string | null;
    dueDate: string | null;
    paidAt: string | null;
    sentAt: string | null;
    viewedAt: string | null;
    sentTo: string | null;
    note: string | null;
    lineItems: unknown;
    createdAt: string;
    updatedAt: string | null;
  }>;
  customers: Array<{
    id: string;
    name: string;
    email: string;
    billingEmail: string | null;
    phone: string | null;
    website: string | null;
    contact: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    country: string | null;
    countryCode: string | null;
    vatNumber: string | null;
    note: string | null;
    createdAt: string;
  }>;
  trackerProjects: Array<{
    id: string;
    name: string;
    description: string | null;
    status: string;
    estimate: number | null;
    currency: string | null;
    rate: number | null;
    billable: boolean | null;
    customerId: string | null;
    createdAt: string;
  }>;
  trackerEntries: Array<{
    id: string;
    date: string | null;
    start: string | null;
    stop: string | null;
    duration: number | null;
    rate: number | null;
    currency: string | null;
    billed: boolean | null;
    description: string | null;
    projectId: string | null;
    assignedId: string | null;
    createdAt: string;
  }>;
  transactionCategories: Array<{
    id: string;
    name: string;
    slug: string | null;
    color: string | null;
    description: string | null;
    parentId: string | null;
    system: boolean | null;
    excluded: boolean | null;
    taxRate: number | null;
    taxType: string | null;
    taxReportingCode: string | null;
    createdAt: string | null;
  }>;
  tags: Array<{
    id: string;
    name: string;
    createdAt: string;
  }>;
  documents: Array<{
    id: string;
    name: string | null;
    title: string | null;
    summary: string | null;
    tag: string | null;
    date: string | null;
    language: string | null;
    processingStatus: string | null;
    pathTokens: string[] | null;
    metadata: unknown;
    createdAt: string | null;
  }>;
  inbox: Array<{
    id: string;
    displayName: string | null;
    fileName: string | null;
    filePath: string[] | null;
    contentType: string | null;
    size: number | null;
    amount: number | null;
    currency: string | null;
    baseAmount: number | null;
    baseCurrency: string | null;
    taxAmount: number | null;
    taxRate: number | null;
    taxType: string | null;
    date: string | null;
    type: string | null;
    status: string | null;
    description: string | null;
    website: string | null;
    senderEmail: string | null;
    invoiceNumber: string | null;
    transactionId: string | null;
    createdAt: string;
  }>;
};

export function countExportItems(dataset: TeamExportDataset): number {
  return (
    dataset.bankAccounts.length +
    dataset.transactions.length +
    dataset.invoices.length +
    dataset.customers.length +
    dataset.trackerProjects.length +
    dataset.trackerEntries.length +
    dataset.transactionCategories.length +
    dataset.tags.length +
    dataset.documents.length +
    dataset.inbox.length
  );
}

export function buildTeamExportZipBuffer(
  dataset: TeamExportDataset,
  exportedAt = new Date(),
): Buffer {
  const totalItems = countExportItems(dataset);
  const manifest = {
    exportedAt: exportedAt.toISOString(),
    teamId: dataset.team?.id ?? null,
    teamName: dataset.team?.name ?? null,
    baseCurrency: dataset.team?.baseCurrency ?? null,
    totalItems,
    counts: {
      bankAccounts: dataset.bankAccounts.length,
      transactions: dataset.transactions.length,
      invoices: dataset.invoices.length,
      customers: dataset.customers.length,
      trackerProjects: dataset.trackerProjects.length,
      trackerEntries: dataset.trackerEntries.length,
      transactionCategories: dataset.transactionCategories.length,
      tags: dataset.tags.length,
      documents: dataset.documents.length,
      inbox: dataset.inbox.length,
    },
  };

  const bankAccountsCsv = serializeCsv(
    [
      "ID",
      "Name",
      "Type",
      "Subtype",
      "Currency",
      "Balance",
      "Base Currency",
      "Base Balance",
      "Manual",
      "Enabled",
      "Created At",
    ],
    dataset.bankAccounts.map((row) => [
      row.id,
      row.name ?? "",
      row.type ?? "",
      row.subtype ?? "",
      row.currency ?? "",
      row.balance ?? "",
      row.baseCurrency ?? "",
      row.baseBalance ?? "",
      row.manual ?? false,
      row.enabled,
      row.createdAt,
    ]),
  );

  const transactionsCsv = serializeCsv(
    [
      "ID",
      "Date",
      "Name",
      "Description",
      "Amount",
      "Currency",
      "Base Amount",
      "Base Currency",
      "Category",
      "Bank Account ID",
      "Status",
      "Method",
      "Internal",
      "Manual",
      "Recurring",
      "Frequency",
      "Counterparty",
      "Merchant",
      "Tax Type",
      "Tax Rate",
      "Tax Amount",
      "Note",
      "Created At",
    ],
    dataset.transactions.map((row) => [
      row.id,
      row.date,
      row.name,
      row.description ?? "",
      row.amount,
      row.currency,
      row.baseAmount ?? "",
      row.baseCurrency ?? "",
      row.categorySlug ?? "",
      row.bankAccountId ?? "",
      row.status ?? "",
      row.method,
      row.internal ?? false,
      row.manual ?? false,
      row.recurring ?? false,
      row.frequency ?? "",
      row.counterpartyName ?? "",
      row.merchantName ?? "",
      row.taxType ?? "",
      row.taxRate ?? "",
      row.taxAmount ?? "",
      row.note ?? "",
      row.createdAt,
    ]),
  );

  const invoicesCsv = serializeCsv(
    [
      "ID",
      "Invoice Number",
      "Status",
      "Customer Name",
      "Customer ID",
      "Amount",
      "Subtotal",
      "VAT",
      "Tax",
      "Discount",
      "Currency",
      "Issue Date",
      "Due Date",
      "Paid At",
      "Sent At",
      "Sent To",
      "Note",
      "Created At",
    ],
    dataset.invoices.map((row) => [
      row.id,
      row.invoiceNumber ?? "",
      row.status,
      row.customerName ?? "",
      row.customerId ?? "",
      row.amount ?? "",
      row.subtotal ?? "",
      row.vat ?? "",
      row.tax ?? "",
      row.discount ?? "",
      row.currency ?? "",
      row.issueDate ?? "",
      row.dueDate ?? "",
      row.paidAt ?? "",
      row.sentAt ?? "",
      row.sentTo ?? "",
      row.note ?? "",
      row.createdAt,
    ]),
  );

  const customersCsv = serializeCsv(
    [
      "ID",
      "Name",
      "Email",
      "Billing Email",
      "Phone",
      "Website",
      "Contact",
      "Address Line 1",
      "Address Line 2",
      "City",
      "State",
      "ZIP",
      "Country",
      "Country Code",
      "VAT Number",
      "Note",
      "Created At",
    ],
    dataset.customers.map((row) => [
      row.id,
      row.name,
      row.email,
      row.billingEmail ?? "",
      row.phone ?? "",
      row.website ?? "",
      row.contact ?? "",
      row.addressLine1 ?? "",
      row.addressLine2 ?? "",
      row.city ?? "",
      row.state ?? "",
      row.zip ?? "",
      row.country ?? "",
      row.countryCode ?? "",
      row.vatNumber ?? "",
      row.note ?? "",
      row.createdAt,
    ]),
  );

  const trackerProjectsCsv = serializeCsv(
    [
      "ID",
      "Name",
      "Description",
      "Status",
      "Billable",
      "Rate",
      "Currency",
      "Estimate",
      "Customer ID",
      "Created At",
    ],
    dataset.trackerProjects.map((row) => [
      row.id,
      row.name,
      row.description ?? "",
      row.status,
      row.billable ?? false,
      row.rate ?? "",
      row.currency ?? "",
      row.estimate ?? "",
      row.customerId ?? "",
      row.createdAt,
    ]),
  );

  const trackerEntriesCsv = serializeCsv(
    [
      "ID",
      "Date",
      "Start",
      "Stop",
      "Duration (s)",
      "Rate",
      "Currency",
      "Billed",
      "Description",
      "Project ID",
      "Assigned ID",
      "Created At",
    ],
    dataset.trackerEntries.map((row) => [
      row.id,
      row.date ?? "",
      row.start ?? "",
      row.stop ?? "",
      row.duration ?? "",
      row.rate ?? "",
      row.currency ?? "",
      row.billed ?? false,
      row.description ?? "",
      row.projectId ?? "",
      row.assignedId ?? "",
      row.createdAt,
    ]),
  );

  const entries: ZipEntryInput[] = [
    {
      name: "manifest.json",
      data: JSON.stringify(manifest, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "team.json",
      data: JSON.stringify(dataset.team, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "bank-accounts.json",
      data: JSON.stringify(dataset.bankAccounts, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "bank-accounts.csv",
      data: bankAccountsCsv,
      modifiedAt: exportedAt,
    },
    {
      name: "transactions.json",
      data: JSON.stringify(dataset.transactions, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "transactions.csv",
      data: transactionsCsv,
      modifiedAt: exportedAt,
    },
    {
      name: "invoices.json",
      data: JSON.stringify(dataset.invoices, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "invoices.csv",
      data: invoicesCsv,
      modifiedAt: exportedAt,
    },
    {
      name: "customers.json",
      data: JSON.stringify(dataset.customers, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "customers.csv",
      data: customersCsv,
      modifiedAt: exportedAt,
    },
    {
      name: "tracker-projects.json",
      data: JSON.stringify(dataset.trackerProjects, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "tracker-projects.csv",
      data: trackerProjectsCsv,
      modifiedAt: exportedAt,
    },
    {
      name: "tracker-entries.json",
      data: JSON.stringify(dataset.trackerEntries, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "tracker-entries.csv",
      data: trackerEntriesCsv,
      modifiedAt: exportedAt,
    },
    {
      name: "transaction-categories.json",
      data: JSON.stringify(dataset.transactionCategories, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "tags.json",
      data: JSON.stringify(dataset.tags, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "documents.json",
      data: JSON.stringify(dataset.documents, null, 2),
      modifiedAt: exportedAt,
    },
    {
      name: "inbox.json",
      data: JSON.stringify(dataset.inbox, null, 2),
      modifiedAt: exportedAt,
    },
  ];

  return buildZipArchive(entries);
}

export async function fetchTeamExportDataset(
  db: Database,
  teamId: string,
): Promise<TeamExportDataset> {
  const [
    teamRows,
    bankAccountRows,
    transactionRows,
    invoiceRows,
    customerRows,
    trackerProjectRows,
    trackerEntryRows,
    categoryRows,
    tagRows,
    documentRows,
    inboxRows,
  ] = await Promise.all([
    db
      .select({
        id: teams.id,
        name: teams.name,
        email: teams.email,
        baseCurrency: teams.baseCurrency,
        countryCode: teams.countryCode,
        fiscalYearStartMonth: teams.fiscalYearStartMonth,
        createdAt: teams.createdAt,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .limit(1),
    db
      .select({
        id: bankAccounts.id,
        name: bankAccounts.name,
        currency: bankAccounts.currency,
        balance: bankAccounts.balance,
        baseBalance: bankAccounts.baseBalance,
        baseCurrency: bankAccounts.baseCurrency,
        type: bankAccounts.type,
        subtype: bankAccounts.subtype,
        manual: bankAccounts.manual,
        enabled: bankAccounts.enabled,
        createdAt: bankAccounts.createdAt,
      })
      .from(bankAccounts)
      .where(eq(bankAccounts.teamId, teamId))
      .orderBy(asc(bankAccounts.createdAt)),
    db
      .select({
        id: transactions.id,
        date: transactions.date,
        name: transactions.name,
        description: transactions.description,
        amount: transactions.amount,
        currency: transactions.currency,
        baseAmount: transactions.baseAmount,
        baseCurrency: transactions.baseCurrency,
        categorySlug: transactions.categorySlug,
        bankAccountId: transactions.bankAccountId,
        status: transactions.status,
        method: transactions.method,
        internal: transactions.internal,
        manual: transactions.manual,
        recurring: transactions.recurring,
        frequency: transactions.frequency,
        counterpartyName: transactions.counterpartyName,
        merchantName: transactions.merchantName,
        taxAmount: transactions.taxAmount,
        taxRate: transactions.taxRate,
        taxType: transactions.taxType,
        note: transactions.note,
        createdAt: transactions.createdAt,
      })
      .from(transactions)
      .where(eq(transactions.teamId, teamId))
      .orderBy(desc(transactions.date), desc(transactions.createdAt)),
    db
      .select({
        id: invoices.id,
        invoiceNumber: invoices.invoiceNumber,
        status: invoices.status,
        amount: invoices.amount,
        currency: invoices.currency,
        vat: invoices.vat,
        tax: invoices.tax,
        subtotal: invoices.subtotal,
        discount: invoices.discount,
        customerId: invoices.customerId,
        customerName: invoices.customerName,
        issueDate: invoices.issueDate,
        dueDate: invoices.dueDate,
        paidAt: invoices.paidAt,
        sentAt: invoices.sentAt,
        viewedAt: invoices.viewedAt,
        sentTo: invoices.sentTo,
        note: invoices.note,
        lineItems: invoices.lineItems,
        createdAt: invoices.createdAt,
        updatedAt: invoices.updatedAt,
      })
      .from(invoices)
      .where(eq(invoices.teamId, teamId))
      .orderBy(desc(invoices.createdAt)),
    db
      .select({
        id: customers.id,
        name: customers.name,
        email: customers.email,
        billingEmail: customers.billingEmail,
        phone: customers.phone,
        website: customers.website,
        contact: customers.contact,
        addressLine1: customers.addressLine1,
        addressLine2: customers.addressLine2,
        city: customers.city,
        state: customers.state,
        zip: customers.zip,
        country: customers.country,
        countryCode: customers.countryCode,
        vatNumber: customers.vatNumber,
        note: customers.note,
        createdAt: customers.createdAt,
      })
      .from(customers)
      .where(eq(customers.teamId, teamId))
      .orderBy(asc(customers.name)),
    db
      .select({
        id: trackerProjects.id,
        name: trackerProjects.name,
        description: trackerProjects.description,
        status: trackerProjects.status,
        estimate: trackerProjects.estimate,
        currency: trackerProjects.currency,
        rate: trackerProjects.rate,
        billable: trackerProjects.billable,
        customerId: trackerProjects.customerId,
        createdAt: trackerProjects.createdAt,
      })
      .from(trackerProjects)
      .where(eq(trackerProjects.teamId, teamId))
      .orderBy(asc(trackerProjects.createdAt)),
    db
      .select({
        id: trackerEntries.id,
        date: trackerEntries.date,
        start: trackerEntries.start,
        stop: trackerEntries.stop,
        duration: trackerEntries.duration,
        rate: trackerEntries.rate,
        currency: trackerEntries.currency,
        billed: trackerEntries.billed,
        description: trackerEntries.description,
        projectId: trackerEntries.projectId,
        assignedId: trackerEntries.assignedId,
        createdAt: trackerEntries.createdAt,
      })
      .from(trackerEntries)
      .where(eq(trackerEntries.teamId, teamId))
      .orderBy(desc(trackerEntries.date), desc(trackerEntries.createdAt)),
    db
      .select({
        id: transactionCategories.id,
        name: transactionCategories.name,
        slug: transactionCategories.slug,
        color: transactionCategories.color,
        description: transactionCategories.description,
        parentId: transactionCategories.parentId,
        system: transactionCategories.system,
        excluded: transactionCategories.excluded,
        taxRate: transactionCategories.taxRate,
        taxType: transactionCategories.taxType,
        taxReportingCode: transactionCategories.taxReportingCode,
        createdAt: transactionCategories.createdAt,
      })
      .from(transactionCategories)
      .where(eq(transactionCategories.teamId, teamId))
      .orderBy(asc(transactionCategories.name)),
    db
      .select({
        id: tags.id,
        name: tags.name,
        createdAt: tags.createdAt,
      })
      .from(tags)
      .where(eq(tags.teamId, teamId))
      .orderBy(asc(tags.name)),
    db
      .select({
        id: documents.id,
        name: documents.name,
        title: documents.title,
        summary: documents.summary,
        tag: documents.tag,
        date: documents.date,
        language: documents.language,
        processingStatus: documents.processingStatus,
        pathTokens: documents.pathTokens,
        metadata: documents.metadata,
        createdAt: documents.createdAt,
      })
      .from(documents)
      .where(
        and(
          eq(documents.teamId, teamId),
          or(
            isNull(documents.name),
            notLike(documents.name, "%.folderPlaceholder"),
          ),
        ),
      )
      .orderBy(desc(documents.createdAt)),
    db
      .select({
        id: inbox.id,
        displayName: inbox.displayName,
        fileName: inbox.fileName,
        filePath: inbox.filePath,
        contentType: inbox.contentType,
        size: inbox.size,
        amount: inbox.amount,
        currency: inbox.currency,
        baseAmount: inbox.baseAmount,
        baseCurrency: inbox.baseCurrency,
        taxAmount: inbox.taxAmount,
        taxRate: inbox.taxRate,
        taxType: inbox.taxType,
        date: inbox.date,
        type: inbox.type,
        status: inbox.status,
        description: inbox.description,
        website: inbox.website,
        senderEmail: inbox.senderEmail,
        invoiceNumber: inbox.invoiceNumber,
        transactionId: inbox.transactionId,
        createdAt: inbox.createdAt,
      })
      .from(inbox)
      .where(and(eq(inbox.teamId, teamId), ne(inbox.status, "deleted")))
      .orderBy(desc(inbox.createdAt)),
  ]);

  return {
    team: teamRows[0] ?? null,
    bankAccounts: bankAccountRows,
    transactions: transactionRows,
    invoices: invoiceRows,
    customers: customerRows,
    trackerProjects: trackerProjectRows,
    trackerEntries: trackerEntryRows,
    transactionCategories: categoryRows,
    tags: tagRows,
    documents: documentRows,
    inbox: inboxRows,
  };
}

export type ExportTeamAllDataResult = {
  id: string;
  status: "completed";
  fullPath: string;
  fileName: string;
  totalItems: number;
  result: {
    filePath: string;
    fullPath: string;
    fileName: string;
    totalItems: number;
  };
};

export async function exportTeamAllData(
  db: Database,
  teamId: string,
  options: { now?: Date } = {},
): Promise<ExportTeamAllDataResult> {
  const now = options.now ?? new Date();
  const dateStamp = now.toISOString().slice(0, 10);
  const fileName = `midday-export-${dateStamp}.zip`;
  const fullPath = `${teamId}/exports/${fileName}`;

  const dataset = await fetchTeamExportDataset(db, teamId);
  const totalItems = countExportItems(dataset);
  const zipBuffer = buildTeamExportZipBuffer(dataset, now);

  const supabase = await createAdminClient();
  const { error: uploadError } = await supabase.storage
    .from("vault")
    .upload(fullPath, zipBuffer, {
      contentType: "application/zip",
      upsert: true,
    });

  if (uploadError) {
    throw new Error(
      `Failed to upload team data export to Vault: ${uploadError.message}`,
    );
  }

  const title = `Midday Data Export (${dateStamp})`;
  const summary = `Full workspace backup containing ${totalItems} records across bank accounts, transactions, invoices, customers, tracker, categories, tags, documents, and inbox.`;
  const metadata = {
    size: zipBuffer.byteLength,
    mimetype: "application/zip",
    contentType: "application/zip",
    exportType: "team-data",
    totalItems,
  };

  const updatedDocuments = await db
    .update(documents)
    .set({
      title,
      summary,
      tag: "exports",
      date: dateStamp,
      processingStatus: "completed",
      metadata,
    })
    .where(and(eq(documents.teamId, teamId), eq(documents.name, fullPath)))
    .returning({ id: documents.id });

  if (updatedDocuments.length === 0) {
    await db.insert(documents).values({
      name: fullPath,
      pathTokens: [teamId, "exports", fileName],
      teamId,
      parentId: "exports",
      title,
      summary,
      tag: "exports",
      date: dateStamp,
      processingStatus: "completed",
      metadata,
    });
  }

  return {
    id: `export-team-${teamId}-${now.getTime()}`,
    status: "completed" as const,
    fullPath,
    fileName,
    totalItems,
    result: {
      filePath: fullPath,
      fullPath,
      fileName,
      totalItems,
    },
  };
}
