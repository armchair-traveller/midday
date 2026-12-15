import { createAdminClient } from "@api/services/supabase";
import { TZDate } from "@date-fns/tz";
import type { Database } from "@midday/db/client";
import {
  checkInvoiceExists,
  deleteInvoice,
  draftInvoice,
  getCustomerById,
  getDueInvoiceRecurring,
  getInvoiceById,
  getNextInvoiceNumber,
  getUpcomingDueRecurring,
  markInvoiceGenerated,
  markUpcomingNotificationSent,
  recordInvoiceGenerationFailure,
  rollbackScheduledInvoiceClaim,
  updateDocumentByFileName,
  updateInvoice,
} from "@midday/db/queries";
import { documents } from "@midday/db/schema";
import {
  DEFAULT_TEMPLATE_LABELS,
  DEFAULT_TEMPLATE_SETTINGS,
  PdfTemplate,
  renderToBuffer,
} from "@midday/invoice";
import { getStartOfDayUTC } from "@midday/invoice/recurring";
import { generateToken } from "@midday/invoice/token";
import { transformCustomerToContent } from "@midday/invoice/utils";
import { createLoggerWithContext } from "@midday/logger";
import { Notifications } from "@midday/notifications";
import { addDays } from "date-fns";
import { v4 as uuidv4 } from "uuid";

const logger = createLoggerWithContext("service:invoices");

export type InvoiceDeliveryType = "create" | "create_and_send";

export interface GenerateAndDeliverInvoiceInput {
  invoiceId: string;
  deliveryType: InvoiceDeliveryType;
}

export interface GenerateAndDeliverInvoiceResult {
  invoiceId: string;
  filename: string;
  fullPath: string;
  fileSize: number;
  emailSent: boolean;
}

export interface InvoiceSweepCounts {
  processed: number;
  skipped: number;
  failed: number;
}

export interface InvoiceCronError {
  sweep: "scheduled" | "recurring" | "upcoming" | "overdue";
  id: string;
  error: string;
}

export interface InvoiceCronSummary {
  scheduled: InvoiceSweepCounts;
  recurring: InvoiceSweepCounts;
  upcoming: InvoiceSweepCounts;
  overdue: InvoiceSweepCounts;
  errors: InvoiceCronError[];
}

export interface InvoiceSweepDeps {
  deliverInvoice?: (
    db: Database,
    input: GenerateAndDeliverInvoiceInput,
  ) => Promise<GenerateAndDeliverInvoiceResult>;
  createNotifications?: (db: Database) => Pick<Notifications, "create">;
  updateInvoiceFn?: typeof updateInvoice;
  rollbackScheduledInvoiceFn?: typeof rollbackScheduledInvoiceClaim;
  getDueInvoiceRecurringFn?: typeof getDueInvoiceRecurring;
  checkInvoiceExistsFn?: typeof checkInvoiceExists;
  getCustomerByIdFn?: typeof getCustomerById;
  getNextInvoiceNumberFn?: typeof getNextInvoiceNumber;
  draftInvoiceFn?: typeof draftInvoice;
  deleteInvoiceFn?: typeof deleteInvoice;
  markInvoiceGeneratedFn?: typeof markInvoiceGenerated;
  recordInvoiceGenerationFailureFn?: typeof recordInvoiceGenerationFailure;
  now?: () => Date;
}

type InvoiceLineItem = {
  name?: string | null;
  quantity?: number;
  unit?: string | null;
  price?: number;
  vat?: number | null;
  tax?: number | null;
  taxRate?: number | null;
  productId?: string;
};

type RecurringInvoiceRecord = Awaited<
  ReturnType<typeof getDueInvoiceRecurring>
>["data"][number];

function parseLineItems(lineItems: unknown): InvoiceLineItem[] | undefined {
  if (!lineItems || !Array.isArray(lineItems)) {
    return undefined;
  }
  return lineItems as InvoiceLineItem[];
}

function validateRecurringDataIntegrity(recurring: RecurringInvoiceRecord): {
  isValid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (recurring.template !== null && typeof recurring.template !== "object") {
    errors.push("Template data is not a valid object");
  }
  if (Array.isArray(recurring.template)) {
    errors.push("Template data is an array, expected object");
  }
  if (!recurring.teamId) {
    errors.push("Missing teamId");
  }
  if (!recurring.userId) {
    errors.push("Missing userId");
  }
  if (!recurring.timezone) {
    errors.push("Missing timezone");
  }
  if (
    typeof recurring.dueDateOffset !== "number" ||
    Number.isNaN(recurring.dueDateOffset)
  ) {
    errors.push("Invalid dueDateOffset");
  }
  if (
    recurring.lineItems !== null &&
    recurring.lineItems !== undefined &&
    !Array.isArray(recurring.lineItems)
  ) {
    errors.push("lineItems is not an array");
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}

function buildInvoiceTemplateFromRecurring(recurring: RecurringInvoiceRecord) {
  const template = (recurring.template as Record<string, unknown>) || {};

  return {
    customerLabel:
      (template.customerLabel as string) ??
      DEFAULT_TEMPLATE_LABELS.customerLabel,
    title: (template.title as string) ?? DEFAULT_TEMPLATE_LABELS.title,
    fromLabel:
      (template.fromLabel as string) ?? DEFAULT_TEMPLATE_LABELS.fromLabel,
    invoiceNoLabel:
      (template.invoiceNoLabel as string) ??
      DEFAULT_TEMPLATE_LABELS.invoiceNoLabel,
    issueDateLabel:
      (template.issueDateLabel as string) ??
      DEFAULT_TEMPLATE_LABELS.issueDateLabel,
    dueDateLabel:
      (template.dueDateLabel as string) ?? DEFAULT_TEMPLATE_LABELS.dueDateLabel,
    descriptionLabel:
      (template.descriptionLabel as string) ??
      DEFAULT_TEMPLATE_LABELS.descriptionLabel,
    priceLabel:
      (template.priceLabel as string) ?? DEFAULT_TEMPLATE_LABELS.priceLabel,
    quantityLabel:
      (template.quantityLabel as string) ??
      DEFAULT_TEMPLATE_LABELS.quantityLabel,
    totalLabel:
      (template.totalLabel as string) ?? DEFAULT_TEMPLATE_LABELS.totalLabel,
    totalSummaryLabel:
      (template.totalSummaryLabel as string) ??
      DEFAULT_TEMPLATE_LABELS.totalSummaryLabel,
    vatLabel: (template.vatLabel as string) ?? DEFAULT_TEMPLATE_LABELS.vatLabel,
    subtotalLabel:
      (template.subtotalLabel as string) ??
      DEFAULT_TEMPLATE_LABELS.subtotalLabel,
    taxLabel: (template.taxLabel as string) ?? DEFAULT_TEMPLATE_LABELS.taxLabel,
    discountLabel:
      (template.discountLabel as string) ??
      DEFAULT_TEMPLATE_LABELS.discountLabel,
    paymentLabel:
      (template.paymentLabel as string) ?? DEFAULT_TEMPLATE_LABELS.paymentLabel,
    noteLabel:
      (template.noteLabel as string) ?? DEFAULT_TEMPLATE_LABELS.noteLabel,
    timezone: recurring.timezone,
    logoUrl: (template.logoUrl as string | null) ?? null,
    currency: recurring.currency ?? DEFAULT_TEMPLATE_SETTINGS.currency,
    dateFormat:
      (template.dateFormat as string) ?? DEFAULT_TEMPLATE_SETTINGS.dateFormat,
    locale: (template.locale as string) ?? DEFAULT_TEMPLATE_SETTINGS.locale,
    size: (template.size as "a4" | "letter") ?? DEFAULT_TEMPLATE_SETTINGS.size,
    includeVat:
      (template.includeVat as boolean) ?? DEFAULT_TEMPLATE_SETTINGS.includeVat,
    includeTax:
      (template.includeTax as boolean) ?? DEFAULT_TEMPLATE_SETTINGS.includeTax,
    includeDiscount:
      (template.includeDiscount as boolean) ??
      DEFAULT_TEMPLATE_SETTINGS.includeDiscount,
    includeDecimals:
      (template.includeDecimals as boolean) ??
      DEFAULT_TEMPLATE_SETTINGS.includeDecimals,
    includeUnits:
      (template.includeUnits as boolean) ??
      DEFAULT_TEMPLATE_SETTINGS.includeUnits,
    includeQr:
      (template.includeQr as boolean) ?? DEFAULT_TEMPLATE_SETTINGS.includeQr,
    includePdf:
      (template.includePdf as boolean) ?? DEFAULT_TEMPLATE_SETTINGS.includePdf,
    includeLineItemTax:
      (template.includeLineItemTax as boolean) ??
      DEFAULT_TEMPLATE_SETTINGS.includeLineItemTax,
    lineItemTaxLabel:
      (template.lineItemTaxLabel as string) ??
      DEFAULT_TEMPLATE_LABELS.lineItemTaxLabel,
    sendCopy:
      (template.sendCopy as boolean) ?? DEFAULT_TEMPLATE_SETTINGS.sendCopy,
    paymentEnabled:
      (template.paymentEnabled as boolean) ??
      DEFAULT_TEMPLATE_SETTINGS.paymentEnabled,
    paymentTermsDays:
      (template.paymentTermsDays as number) ??
      DEFAULT_TEMPLATE_SETTINGS.paymentTermsDays,
    taxRate: (template.taxRate as number) ?? DEFAULT_TEMPLATE_SETTINGS.taxRate,
    vatRate: (template.vatRate as number) ?? DEFAULT_TEMPLATE_SETTINGS.vatRate,
    deliveryType: "create_and_send" as const,
  };
}

export type InvoiceDeliveryErrorCode =
  | "MISSING_CUSTOMER_EMAIL"
  | "MISSING_REQUIRED_FIELDS"
  | "EMAIL_DELIVERY_FAILED";

export class InvoiceDeliveryError extends Error {
  readonly code: InvoiceDeliveryErrorCode;

  constructor(code: InvoiceDeliveryErrorCode, message: string) {
    super(message);
    this.name = "InvoiceDeliveryError";
    this.code = code;
  }
}

export function resolveInvoiceCustomerEmail(
  customer?: { email?: string | null; billingEmail?: string | null } | null,
): string | null {
  const primary = customer?.email?.trim();
  if (primary) {
    return primary;
  }

  const billingEmail = customer?.billingEmail
    ?.split(",")
    .map((e) => e.trim())
    .find(Boolean);

  return billingEmail ?? null;
}

export interface GenerateAndDeliverInvoiceDeps {
  getInvoiceByIdFn?: typeof getInvoiceById;
  updateInvoiceFn?: typeof updateInvoice;
  updateDocumentByFileNameFn?: typeof updateDocumentByFileName;
  createNotifications?: (db: Database) => Pick<Notifications, "create">;
  renderPdf?: (invoice: unknown) => Promise<Buffer>;
  uploadPdf?: (fullPath: string, buffer: Buffer) => Promise<void>;
}

/**
 * Generates an invoice PDF, uploads it to Supabase Storage `vault`, updates
 * the invoice record, and optionally delivers the invoice email (passing the
 * in-memory PDF buffer directly when `template.includePdf` is enabled).
 */
export async function generateAndDeliverInvoice(
  db: Database,
  { invoiceId, deliveryType }: GenerateAndDeliverInvoiceInput,
  deps: GenerateAndDeliverInvoiceDeps = {},
): Promise<GenerateAndDeliverInvoiceResult> {
  const getInvoice = deps.getInvoiceByIdFn ?? getInvoiceById;
  const updateInvoiceFn = deps.updateInvoiceFn ?? updateInvoice;

  const invoiceData = await getInvoice(db, { id: invoiceId });

  if (!invoiceData) {
    throw new Error(`Invoice not found: ${invoiceId}`);
  }

  const { user, ...invoice } = invoiceData;

  if (!invoice.template) {
    throw new Error(`Invoice ${invoiceId} has no template configured`);
  }

  let customerEmail: string | null = null;

  if (deliveryType === "create_and_send") {
    customerEmail = resolveInvoiceCustomerEmail(invoiceData.customer);

    if (!customerEmail) {
      throw new InvoiceDeliveryError(
        "MISSING_CUSTOMER_EMAIL",
        "Customer email is required to send this invoice",
      );
    }

    if (!invoiceData.invoiceNumber || !invoiceData.customer?.name) {
      throw new InvoiceDeliveryError(
        "MISSING_REQUIRED_FIELDS",
        "Invoice is missing required customer or invoice number details",
      );
    }
  }

  const buffer = deps.renderPdf
    ? await deps.renderPdf(invoice)
    : await renderToBuffer(await PdfTemplate(invoice));
  const filename = `${invoiceData.invoiceNumber}.pdf`;
  const fullPath = `${invoiceData.teamId}/invoices/${filename}`;

  if (deps.uploadPdf) {
    await deps.uploadPdf(fullPath, buffer);
  } else {
    const supabase = await createAdminClient();
    const { error: uploadError } = await supabase.storage
      .from("vault")
      .upload(fullPath, buffer, {
        contentType: "application/pdf",
        upsert: true,
      });

    if (uploadError) {
      logger.error("Failed to upload invoice PDF", {
        invoiceId,
        fullPath,
        error: uploadError.message,
      });
      throw new Error(`Failed to upload PDF: ${uploadError.message}`);
    }
  }

  const updateDocumentFn =
    deps.updateDocumentByFileNameFn ?? updateDocumentByFileName;

  if (deps.updateDocumentByFileNameFn || typeof db.update === "function") {
    try {
      const summary = invoiceData.customer?.name
        ? `Invoice ${invoiceData.invoiceNumber} for ${invoiceData.customer.name}`
        : `Invoice ${invoiceData.invoiceNumber}`;
      const documentDate = invoiceData.issueDate
        ? invoiceData.issueDate.slice(0, 10)
        : undefined;
      const documentMetadata = {
        size: buffer.length,
        mimetype: "application/pdf",
      };

      const updatedDocument = await updateDocumentFn(db, {
        fileName: fullPath,
        teamId: invoiceData.teamId,
        title: filename,
        summary,
        date: documentDate,
        tag: "invoice",
        processingStatus: "completed",
        metadata: documentMetadata,
      });

      if (!updatedDocument && typeof db.insert === "function") {
        await db.insert(documents).values({
          name: fullPath,
          pathTokens: [invoiceData.teamId, "invoices", filename],
          teamId: invoiceData.teamId,
          parentId: "invoices",
          title: filename,
          summary,
          date: documentDate,
          tag: "invoice",
          processingStatus: "completed",
          metadata: documentMetadata,
        });
      }
    } catch (docError) {
      logger.warn("Failed to mark invoice PDF document completed in vault", {
        invoiceId,
        fullPath,
        error: docError instanceof Error ? docError.message : String(docError),
      });
    }
  }

  const updated = await updateInvoiceFn(db, {
    id: invoiceId,
    teamId: invoiceData.teamId,
    filePath: [invoiceData.teamId, "invoices", filename],
    fileSize: buffer.length,
  });

  if (!updated) {
    throw new Error(`Failed to update invoice with file info: ${invoiceId}`);
  }

  let emailSent = false;

  if (deliveryType === "create_and_send" && customerEmail) {
    const template = invoiceData.template as Record<string, unknown> | null;
    const userEmail = user?.email;
    const shouldSendCopy = Boolean(template?.sendCopy);

    const attachments = template?.includePdf
      ? [
          {
            content: Buffer.from(buffer).toString("base64"),
            filename,
          },
        ]
      : undefined;

    const billingEmails = invoiceData.customer?.billingEmail
      ? invoiceData.customer.billingEmail
          .split(",")
          .map((e) => e.trim())
          .filter(Boolean)
      : [];

    const bcc = [
      ...billingEmails.filter((e) => e !== customerEmail),
      ...(shouldSendCopy && userEmail ? [userEmail] : []),
    ];

    const notifications = deps.createNotifications
      ? deps.createNotifications(db)
      : new Notifications(db);

    const notificationResult = await notifications.create(
      "invoice_sent",
      invoiceData.teamId,
      {
        invoiceId,
        invoiceNumber: invoiceData.invoiceNumber!,
        customerName: invoiceData.customer!.name,
        customerEmail,
        token: invoiceData.token,
        amount: invoiceData.amount ?? undefined,
        currency: invoiceData.currency ?? undefined,
        dueDate: invoiceData.dueDate ?? undefined,
        emailSubject: (template?.emailSubject as string) ?? undefined,
        emailHeading: (template?.emailHeading as string) ?? undefined,
        emailBody: (template?.emailBody as string) ?? undefined,
        emailButtonText: (template?.emailButtonText as string) ?? undefined,
        logoUrl: (template?.logoUrl as string) ?? undefined,
        dueDateLabel: (template?.dueDateLabel as string) ?? undefined,
        invoiceNoLabel: (template?.invoiceNoLabel as string) ?? undefined,
        locale: (template?.locale as string) ?? undefined,
        dateFormat: (template?.dateFormat as string) ?? undefined,
      },
      {
        sendEmail: true,
        bcc,
        attachments,
        replyTo: invoiceData.team?.email ?? undefined,
      },
    );

    const sent = notificationResult?.emails?.sent ?? 0;
    const failed = notificationResult?.emails?.failed ?? 0;

    if (failed > 0 || sent === 0) {
      logger.error("Failed to deliver invoice email", {
        invoiceId,
        sent,
        failed,
        skipped: notificationResult?.emails?.skipped ?? 0,
      });
      throw new InvoiceDeliveryError(
        "EMAIL_DELIVERY_FAILED",
        "Failed to send invoice email. Please check your email settings and try again.",
      );
    }

    emailSent = true;

    const statusUpdated = await updateInvoiceFn(db, {
      id: invoiceId,
      teamId: invoiceData.teamId,
      status: "unpaid",
      sentTo: customerEmail,
      sentAt: new Date().toISOString(),
    });

    if (!statusUpdated) {
      logger.error("Failed to update invoice status after email", {
        invoiceId,
      });
    }
  }

  return {
    invoiceId,
    filename,
    fullPath,
    fileSize: buffer.length,
    emailSent,
  };
}

/**
 * Sends a payment reminder email for an unpaid/overdue invoice.
 */
export async function sendInvoiceReminder(
  db: Database,
  { invoiceId }: { invoiceId: string },
  deps: Pick<
    GenerateAndDeliverInvoiceDeps,
    "getInvoiceByIdFn" | "createNotifications"
  > = {},
): Promise<{ invoiceId: string; customerEmail: string }> {
  const getInvoice = deps.getInvoiceByIdFn ?? getInvoiceById;
  const invoice = await getInvoice(db, { id: invoiceId });

  if (!invoice) {
    throw new Error(`Invoice not found: ${invoiceId}`);
  }

  const customerEmail = resolveInvoiceCustomerEmail(invoice.customer);

  if (!customerEmail) {
    throw new InvoiceDeliveryError(
      "MISSING_CUSTOMER_EMAIL",
      "Customer email is required to send this invoice",
    );
  }

  if (!invoice.invoiceNumber || !invoice.customer?.name) {
    throw new InvoiceDeliveryError(
      "MISSING_REQUIRED_FIELDS",
      "Invoice is missing required customer or invoice number details",
    );
  }

  const notifications = deps.createNotifications
    ? deps.createNotifications(db)
    : new Notifications(db);

  const notificationResult = await notifications.create(
    "invoice_reminder_sent",
    invoice.teamId,
    {
      invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      customerName: invoice.customer.name,
      customerEmail,
      token: invoice.token,
      amount: invoice.amount ?? undefined,
      currency: invoice.currency ?? undefined,
      dueDate: invoice.dueDate ?? undefined,
    },
    {
      sendEmail: true,
      replyTo: invoice.team?.email ?? undefined,
    },
  );

  const sent = notificationResult?.emails?.sent ?? 0;
  const failed = notificationResult?.emails?.failed ?? 0;

  if (failed > 0 || sent === 0) {
    logger.error("Failed to deliver invoice reminder email", {
      invoiceId,
      sent,
      failed,
      skipped: notificationResult?.emails?.skipped ?? 0,
    });
    throw new InvoiceDeliveryError(
      "EMAIL_DELIVERY_FAILED",
      "Failed to send invoice reminder email. Please check your email settings and try again.",
    );
  }

  return { invoiceId, customerEmail };
}

function extractRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) {
    return result as T[];
  }
  if (
    result &&
    typeof result === "object" &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

/**
 * Sweep 1: Atomically claims due one-time scheduled invoices and delivers each.
 */
export async function runScheduledInvoicesSweep(
  db: Database,
  deps: InvoiceSweepDeps = {},
): Promise<{ counts: InvoiceSweepCounts; errors: InvoiceCronError[] }> {
  const deliverInvoice = deps.deliverInvoice ?? generateAndDeliverInvoice;
  const rollbackScheduledInvoiceFn =
    deps.rollbackScheduledInvoiceFn ?? rollbackScheduledInvoiceClaim;
  const errors: InvoiceCronError[] = [];
  let processed = 0;
  let failed = 0;

  const claimed = await db.execute(
    "UPDATE invoices SET status = 'unpaid', scheduled_job_id = NULL WHERE status = 'scheduled' AND invoice_recurring_id IS NULL AND scheduled_at <= NOW() RETURNING id, team_id",
  );
  const rows = extractRows<{ id: string; team_id?: string }>(claimed);

  for (const row of rows) {
    try {
      await deliverInvoice(db, {
        invoiceId: row.id,
        deliveryType: "create_and_send",
      });
      processed++;
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message : String(error);
      logger.error("Failed to deliver scheduled invoice", {
        invoiceId: row.id,
        error: message,
      });

      try {
        await rollbackScheduledInvoiceFn(db, {
          id: row.id,
          teamId: row.team_id,
        });
      } catch (rollbackError) {
        logger.error("Failed to roll back scheduled invoice status", {
          invoiceId: row.id,
          error:
            rollbackError instanceof Error
              ? rollbackError.message
              : String(rollbackError),
        });
      }

      errors.push({
        sweep: "scheduled",
        id: row.id,
        error: message,
      });
    }
  }

  return {
    counts: { processed, skipped: 0, failed },
    errors,
  };
}

/**
 * Sweep 2: Generates and delivers due recurring invoices idempotently.
 */
export async function runRecurringInvoicesSweep(
  db: Database,
  deps: InvoiceSweepDeps = {},
): Promise<{ counts: InvoiceSweepCounts; errors: InvoiceCronError[] }> {
  if (process.env.DISABLE_RECURRING_INVOICES === "true") {
    return {
      counts: { processed: 0, skipped: 0, failed: 0 },
      errors: [],
    };
  }

  const deliverInvoice = deps.deliverInvoice ?? generateAndDeliverInvoice;
  const notifications = deps.createNotifications
    ? deps.createNotifications(db)
    : new Notifications(db);
  const getDueRecurringFn =
    deps.getDueInvoiceRecurringFn ?? getDueInvoiceRecurring;
  const checkInvoiceExistsFn = deps.checkInvoiceExistsFn ?? checkInvoiceExists;
  const getCustomerByIdFn = deps.getCustomerByIdFn ?? getCustomerById;
  const getNextInvoiceNumberFn =
    deps.getNextInvoiceNumberFn ?? getNextInvoiceNumber;
  const draftInvoiceFn = deps.draftInvoiceFn ?? draftInvoice;
  const updateInvoiceFn = deps.updateInvoiceFn ?? updateInvoice;
  const deleteInvoiceFn = deps.deleteInvoiceFn ?? deleteInvoice;
  const markInvoiceGeneratedFn =
    deps.markInvoiceGeneratedFn ?? markInvoiceGenerated;
  const recordInvoiceGenerationFailureFn =
    deps.recordInvoiceGenerationFailureFn ?? recordInvoiceGenerationFailure;

  const { data: dueRecurring } = await getDueRecurringFn(db);
  const errors: InvoiceCronError[] = [];
  let processed = 0;
  let skipped = 0;
  let failed = 0;

  for (const recurring of dueRecurring) {
    try {
      const nextSequence = recurring.invoicesGenerated + 1;

      const existingInvoice = await checkInvoiceExistsFn(db, {
        invoiceRecurringId: recurring.id,
        recurringSequence: nextSequence,
      });

      if (existingInvoice) {
        if (
          existingInvoice.status === "draft" ||
          existingInvoice.status === "scheduled"
        ) {
          await deliverInvoice(db, {
            invoiceId: existingInvoice.id,
            deliveryType: "create_and_send",
          });

          const updatedRecurring = await markInvoiceGeneratedFn(db, {
            id: recurring.id,
            teamId: recurring.teamId,
          });

          processed++;

          const invoiceNumber =
            existingInvoice.invoiceNumber ?? `REC-${nextSequence}`;

          try {
            await notifications.create(
              "invoice_created",
              recurring.teamId,
              {
                invoiceId: existingInvoice.id,
                invoiceNumber,
                customerName: recurring.customerName ?? undefined,
                amount: recurring.amount ?? undefined,
                currency: recurring.currency ?? undefined,
              },
              { sendEmail: false },
            );

            if (updatedRecurring?.status === "completed") {
              await notifications.create(
                "recurring_series_completed",
                recurring.teamId,
                {
                  invoiceId: existingInvoice.id,
                  invoiceNumber,
                  customerName: recurring.customerName ?? undefined,
                  recurringId: recurring.id,
                  totalGenerated: nextSequence,
                },
                { sendEmail: false },
              );
            }
          } catch (notifyError) {
            logger.warn("Failed to create recurring invoice notifications", {
              invoiceId: existingInvoice.id,
              recurringId: recurring.id,
              error:
                notifyError instanceof Error
                  ? notifyError.message
                  : String(notifyError),
            });
          }

          continue;
        }

        await markInvoiceGeneratedFn(db, {
          id: recurring.id,
          teamId: recurring.teamId,
        });
        skipped++;
        continue;
      }

      const validation = validateRecurringDataIntegrity(recurring);
      if (!validation.isValid) {
        throw new Error(
          `Recurring series has invalid template data: ${validation.errors.join(", ")}`,
        );
      }

      if (!recurring.customerId) {
        throw new Error(
          `Recurring invoice customer was deleted: ${recurring.customerName ?? recurring.id}`,
        );
      }

      const customer = await getCustomerByIdFn(db, {
        id: recurring.customerId,
        teamId: recurring.teamId,
      });

      if (!customer) {
        throw new Error(
          `Customer ${recurring.customerId} not found for recurring series ${recurring.id}`,
        );
      }

      const customerEmail = resolveInvoiceCustomerEmail(customer);
      if (!customerEmail) {
        throw new Error(
          `Customer ${customer.name ?? recurring.customerName ?? "unknown"} has no email address`,
        );
      }

      const customerDetails = transformCustomerToContent(customer);

      const invoiceId = uuidv4();
      const invoiceNumber = await getNextInvoiceNumberFn(db, recurring.teamId);
      const token = await generateToken(invoiceId);

      const scheduledDate = recurring.nextScheduledAt
        ? new Date(recurring.nextScheduledAt)
        : deps.now
          ? deps.now()
          : new Date();
      const issueDateUTC = getStartOfDayUTC(scheduledDate);
      const issueDate = issueDateUTC.toISOString();
      const dueDate = addDays(
        issueDateUTC,
        recurring.dueDateOffset,
      ).toISOString();

      const template = buildInvoiceTemplateFromRecurring(recurring);

      await db.transaction(async (tx) => {
        await draftInvoiceFn(tx, {
          id: invoiceId,
          teamId: recurring.teamId,
          userId: recurring.userId,
          token,
          template,
          templateId: recurring.templateId ?? undefined,
          paymentDetails: recurring.paymentDetails ?? null,
          fromDetails: recurring.fromDetails ?? null,
          customerDetails,
          noteDetails: recurring.noteDetails ?? null,
          dueDate,
          issueDate,
          invoiceNumber,
          vat: recurring.vat ?? undefined,
          tax: recurring.tax ?? undefined,
          discount: recurring.discount ?? undefined,
          subtotal: recurring.subtotal ?? undefined,
          topBlock: recurring.topBlock ?? null,
          bottomBlock: recurring.bottomBlock ?? null,
          amount: recurring.amount ?? undefined,
          lineItems: parseLineItems(recurring.lineItems),
          customerId: recurring.customerId ?? undefined,
          customerName: recurring.customerName ?? undefined,
        });

        await updateInvoiceFn(tx, {
          id: invoiceId,
          teamId: recurring.teamId,
          invoiceRecurringId: recurring.id,
          recurringSequence: nextSequence,
        });
      });

      try {
        await deliverInvoice(db, {
          invoiceId,
          deliveryType: "create_and_send",
        });
      } catch (deliveryError) {
        try {
          await deleteInvoiceFn(db, {
            id: invoiceId,
            teamId: recurring.teamId,
          });
        } catch (cleanupError) {
          logger.warn(
            "Failed to clean up undelivered recurring invoice draft",
            {
              invoiceId,
              recurringId: recurring.id,
              error:
                cleanupError instanceof Error
                  ? cleanupError.message
                  : String(cleanupError),
            },
          );
        }
        throw deliveryError;
      }

      const updatedRecurring = await markInvoiceGeneratedFn(db, {
        id: recurring.id,
        teamId: recurring.teamId,
      });

      processed++;

      try {
        await notifications.create(
          "invoice_created",
          recurring.teamId,
          {
            invoiceId,
            invoiceNumber,
            customerName: recurring.customerName ?? undefined,
            amount: recurring.amount ?? undefined,
            currency: recurring.currency ?? undefined,
          },
          { sendEmail: false },
        );

        if (updatedRecurring?.status === "completed") {
          await notifications.create(
            "recurring_series_completed",
            recurring.teamId,
            {
              invoiceId,
              invoiceNumber,
              customerName: recurring.customerName ?? undefined,
              recurringId: recurring.id,
              totalGenerated: nextSequence,
            },
            { sendEmail: false },
          );
        }
      } catch (notifyError) {
        logger.warn("Failed to create recurring invoice notifications", {
          invoiceId,
          recurringId: recurring.id,
          error:
            notifyError instanceof Error
              ? notifyError.message
              : String(notifyError),
        });
      }
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message : String(error);
      logger.error("Failed to generate recurring invoice", {
        recurringId: recurring.id,
        error: message,
      });

      const { autoPaused } = await recordInvoiceGenerationFailureFn(db, {
        id: recurring.id,
        teamId: recurring.teamId,
      });

      if (autoPaused) {
        try {
          await notifications.create(
            "recurring_series_paused",
            recurring.teamId,
            {
              recurringId: recurring.id,
              customerName: recurring.customerName ?? undefined,
              reason: "auto_failure",
              failureCount: 3,
            },
            { sendEmail: false },
          );
        } catch (notifyError) {
          logger.error("Failed to send recurring_series_paused notification", {
            recurringId: recurring.id,
            error:
              notifyError instanceof Error
                ? notifyError.message
                : String(notifyError),
          });
        }
      }

      errors.push({
        sweep: "recurring",
        id: recurring.id,
        error: message,
      });
    }
  }

  return {
    counts: { processed, skipped, failed },
    errors,
  };
}

/**
 * Sweep 3: Sends 24-hour advance notifications for upcoming recurring invoices.
 */
export async function runUpcomingRecurringSweep(
  db: Database,
  deps: InvoiceSweepDeps = {},
): Promise<{ counts: InvoiceSweepCounts; errors: InvoiceCronError[] }> {
  if (process.env.DISABLE_UPCOMING_NOTIFICATIONS === "true") {
    return {
      counts: { processed: 0, skipped: 0, failed: 0 },
      errors: [],
    };
  }

  const notifications = deps.createNotifications
    ? deps.createNotifications(db)
    : new Notifications(db);

  const { data: upcomingRecurring } = await getUpcomingDueRecurring(db, 24);
  if (upcomingRecurring.length === 0) {
    return {
      counts: { processed: 0, skipped: 0, failed: 0 },
      errors: [],
    };
  }

  const eligibleInvoices = upcomingRecurring.filter((recurring) => {
    if (recurring.upcomingNotificationSentAt && recurring.nextScheduledAt) {
      const notificationSentAt = new Date(recurring.upcomingNotificationSentAt);
      const nextScheduled = new Date(recurring.nextScheduledAt);
      const hoursDiff =
        (nextScheduled.getTime() - notificationSentAt.getTime()) /
        (1000 * 60 * 60);
      if (hoursDiff <= 25) {
        return false;
      }
    }
    return true;
  });

  const skipped = upcomingRecurring.length - eligibleInvoices.length;
  const invoicesByTeam = new Map<string, typeof eligibleInvoices>();

  for (const invoice of eligibleInvoices) {
    const existing = invoicesByTeam.get(invoice.teamId) ?? [];
    existing.push(invoice);
    invoicesByTeam.set(invoice.teamId, existing);
  }

  const errors: InvoiceCronError[] = [];
  let processed = 0;
  let failed = 0;

  for (const [teamId, teamInvoices] of invoicesByTeam.entries()) {
    try {
      await notifications.create(
        "recurring_invoice_upcoming",
        teamId,
        {
          invoices: teamInvoices.map((inv) => ({
            recurringId: inv.id,
            customerName: inv.customerName ?? undefined,
            amount: inv.amount ?? undefined,
            currency: inv.currency ?? undefined,
            scheduledAt: inv.nextScheduledAt!,
            frequency: inv.frequency,
          })),
          count: teamInvoices.length,
        },
        { sendEmail: true },
      );

      for (const invoice of teamInvoices) {
        await markUpcomingNotificationSent(db, {
          id: invoice.id,
          teamId: invoice.teamId,
        });
      }

      processed++;
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message : String(error);
      logger.error("Failed to send upcoming recurring notification", {
        teamId,
        error: message,
      });
      errors.push({
        sweep: "upcoming",
        id: teamId,
        error: message,
      });
    }
  }

  return {
    counts: { processed, skipped, failed },
    errors,
  };
}

/**
 * Sweep 4: Marks unpaid invoices past their timezone-aware due date as overdue
 * and sends `invoice_overdue` notifications.
 */
export async function runOverdueInvoicesSweep(
  db: Database,
  deps: InvoiceSweepDeps = {},
): Promise<{ counts: InvoiceSweepCounts; errors: InvoiceCronError[] }> {
  const notifications = deps.createNotifications
    ? deps.createNotifications(db)
    : new Notifications(db);
  const updateInvoiceFn = deps.updateInvoiceFn ?? updateInvoice;
  const now = deps.now ? deps.now() : new Date();

  const unpaidInvoices = await db.query.invoices.findMany({
    where: (invoices, { eq, and, isNotNull }) =>
      and(eq(invoices.status, "unpaid"), isNotNull(invoices.dueDate)),
    columns: {
      id: true,
      teamId: true,
      invoiceNumber: true,
      customerName: true,
      dueDate: true,
      template: true,
    },
  });

  const errors: InvoiceCronError[] = [];
  let processed = 0;
  let skipped = 0;
  let failed = 0;

  for (const invoice of unpaidInvoices) {
    if (!invoice.dueDate) {
      skipped++;
      continue;
    }

    const template = invoice.template as { timezone?: string } | null;
    const timezone = template?.timezone || "UTC";

    let isOverdue = false;
    try {
      isOverdue =
        new TZDate(invoice.dueDate, timezone) < new TZDate(now, timezone);
    } catch {
      isOverdue = new TZDate(invoice.dueDate, "UTC") < new TZDate(now, "UTC");
    }

    if (!isOverdue) {
      skipped++;
      continue;
    }

    try {
      await updateInvoiceFn(db, {
        id: invoice.id,
        teamId: invoice.teamId,
        // Postgres invoice_status enum includes 'overdue'
        status: "overdue" as unknown as "unpaid",
      });

      await notifications.create(
        "invoice_overdue",
        invoice.teamId,
        {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber ?? "",
          customerName: invoice.customerName ?? "",
          source: "system",
        },
        { sendEmail: true },
      );

      processed++;
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message : String(error);
      logger.error("Failed to mark invoice overdue", {
        invoiceId: invoice.id,
        error: message,
      });
      errors.push({
        sweep: "overdue",
        id: invoice.id,
        error: message,
      });
    }
  }

  return {
    counts: { processed, skipped, failed },
    errors,
  };
}

/**
 * Runs all 4 invoice cron sweeps sequentially and returns structured counts.
 */
export async function runInvoiceCronSweeps(
  db: Database,
  deps: InvoiceSweepDeps = {},
): Promise<InvoiceCronSummary> {
  const scheduled = await runScheduledInvoicesSweep(db, deps);
  const recurring = await runRecurringInvoicesSweep(db, deps);
  const upcoming = await runUpcomingRecurringSweep(db, deps);
  const overdue = await runOverdueInvoicesSweep(db, deps);

  return {
    scheduled: scheduled.counts,
    recurring: recurring.counts,
    upcoming: upcoming.counts,
    overdue: overdue.counts,
    errors: [
      ...scheduled.errors,
      ...recurring.errors,
      ...upcoming.errors,
      ...overdue.errors,
    ],
  };
}
