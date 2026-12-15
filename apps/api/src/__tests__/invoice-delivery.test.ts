import { describe, expect, mock, test } from "bun:test";
import type { Database } from "@midday/db/client";
import type { getInvoiceById, updateInvoice } from "@midday/db/queries";
import type { Notifications } from "@midday/notifications";
import {
  generateAndDeliverInvoice,
  InvoiceDeliveryError,
  resolveInvoiceCustomerEmail,
  sendInvoiceReminder,
} from "../services/invoices";

const fakeDb = {} as Database;
const INVOICE_ID = "a1b2c3d4-e5f6-4789-a012-345678901234";
const TEAM_ID = "b2c3d4e5-f6a7-4890-b123-456789012345";

type InvoiceRecord = NonNullable<Awaited<ReturnType<typeof getInvoiceById>>>;
type UpdateInvoiceResult = Awaited<ReturnType<typeof updateInvoice>>;
type NotificationsCreate = Pick<Notifications, "create">["create"];

function createInvoiceRecord(
  overrides: Partial<Record<string, unknown>> = {},
): InvoiceRecord {
  return {
    id: INVOICE_ID,
    teamId: TEAM_ID,
    invoiceNumber: "INV-0042",
    token: "signed-token",
    status: "draft",
    amount: 250,
    currency: "USD",
    dueDate: "2026-07-01T00:00:00.000Z",
    template: {
      includePdf: false,
      sendCopy: false,
    },
    customer: {
      id: "c3d4e5f6-a7b8-4901-c234-567890123456",
      name: "Acme Corp",
      email: "billing@acme.test",
      billingEmail: null,
    },
    team: {
      name: "Studio",
      email: "owner@studio.test",
    },
    user: {
      email: "owner@studio.test",
    },
    ...overrides,
  } as unknown as InvoiceRecord;
}

describe("resolveInvoiceCustomerEmail", () => {
  test("prefers trimmed primary customer email and falls back to first billingEmail", () => {
    expect(
      resolveInvoiceCustomerEmail({
        email: "  ap@acme.test ",
        billingEmail: "finance@acme.test",
      }),
    ).toBe("ap@acme.test");

    expect(
      resolveInvoiceCustomerEmail({
        email: "   ",
        billingEmail: " finance@acme.test, other@acme.test ",
      }),
    ).toBe("finance@acme.test");

    expect(
      resolveInvoiceCustomerEmail({ email: "", billingEmail: " , " }),
    ).toBeNull();
    expect(resolveInvoiceCustomerEmail(null)).toBeNull();
  });
});

describe("generateAndDeliverInvoice", () => {
  test("rejects create_and_send when customer email is missing BEFORE rendering PDF or mutating DB", async () => {
    const renderPdf = mock(async () => Buffer.from("%PDF-1.4"));
    const uploadPdf = mock(async () => {});
    const updateInvoiceFn = mock(
      async () => ({ id: INVOICE_ID }) as unknown as UpdateInvoiceResult,
    );
    const notifyCreate = mock(async () => ({
      type: "invoice_sent",
      activities: 1,
      emails: { sent: 1, skipped: 0, failed: 0 },
    }));

    await expect(
      generateAndDeliverInvoice(
        fakeDb,
        { invoiceId: INVOICE_ID, deliveryType: "create_and_send" },
        {
          getInvoiceByIdFn: mock(async () =>
            createInvoiceRecord({
              customer: { name: "Acme Corp", email: "", billingEmail: null },
            }),
          ),
          renderPdf,
          uploadPdf,
          updateInvoiceFn: updateInvoiceFn as unknown as typeof updateInvoice,
          createNotifications: () => ({
            create: notifyCreate as unknown as NotificationsCreate,
          }),
        },
      ),
    ).rejects.toThrow(InvoiceDeliveryError);

    expect(renderPdf).not.toHaveBeenCalled();
    expect(uploadPdf).not.toHaveBeenCalled();
    expect(updateInvoiceFn).not.toHaveBeenCalled();
    expect(notifyCreate).not.toHaveBeenCalled();
  });

  test("throws EMAIL_DELIVERY_FAILED and does NOT mark sentAt/sentTo/unpaid when Resend returns failed > 0", async () => {
    const updateCalls: Array<Parameters<typeof updateInvoice>[1]> = [];
    const updateInvoiceFn = mock(
      async (_db: Database, params: Parameters<typeof updateInvoice>[1]) => {
        updateCalls.push(params);
        return { id: INVOICE_ID } as unknown as UpdateInvoiceResult;
      },
    );
    const notifyCreate = mock(async () => ({
      type: "invoice_sent",
      activities: 1,
      emails: { sent: 0, skipped: 0, failed: 1 },
    }));

    let caught: unknown;
    try {
      await generateAndDeliverInvoice(
        fakeDb,
        { invoiceId: INVOICE_ID, deliveryType: "create_and_send" },
        {
          getInvoiceByIdFn: mock(async () => createInvoiceRecord()),
          renderPdf: mock(async () => Buffer.from("%PDF-1.4")),
          uploadPdf: mock(async () => {}),
          updateInvoiceFn: updateInvoiceFn as unknown as typeof updateInvoice,
          createNotifications: () => ({
            create: notifyCreate as unknown as NotificationsCreate,
          }),
        },
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(InvoiceDeliveryError);
    expect((caught as InvoiceDeliveryError).code).toBe("EMAIL_DELIVERY_FAILED");

    // Only the filePath/fileSize metadata update ran; never sentAt/sentTo/status
    expect(updateCalls).toHaveLength(1);
    const firstCallArgs = updateCalls[0];
    expect(firstCallArgs).toMatchObject({
      id: INVOICE_ID,
      filePath: [TEAM_ID, "invoices", "INV-0042.pdf"],
    });
    expect(firstCallArgs?.status).toBeUndefined();
    expect(firstCallArgs?.sentAt).toBeUndefined();
    expect(firstCallArgs?.sentTo).toBeUndefined();
  });

  test("throws EMAIL_DELIVERY_FAILED when Resend returns sent === 0 and failed === 0", async () => {
    const updateInvoiceFn = mock(
      async () => ({ id: INVOICE_ID }) as unknown as UpdateInvoiceResult,
    );
    const notifyCreate = mock(async () => ({
      type: "invoice_sent",
      activities: 1,
      emails: { sent: 0, skipped: 1, failed: 0 },
    }));

    await expect(
      generateAndDeliverInvoice(
        fakeDb,
        { invoiceId: INVOICE_ID, deliveryType: "create_and_send" },
        {
          getInvoiceByIdFn: mock(async () => createInvoiceRecord()),
          renderPdf: mock(async () => Buffer.from("%PDF-1.4")),
          uploadPdf: mock(async () => {}),
          updateInvoiceFn: updateInvoiceFn as unknown as typeof updateInvoice,
          createNotifications: () => ({
            create: notifyCreate as unknown as NotificationsCreate,
          }),
        },
      ),
    ).rejects.toThrow(InvoiceDeliveryError);

    expect(updateInvoiceFn).toHaveBeenCalledTimes(1);
  });

  test("marks emailSent=true and writes sentAt/sentTo/unpaid when Resend succeeds", async () => {
    const updateCalls: Array<Parameters<typeof updateInvoice>[1]> = [];
    const updateInvoiceFn = mock(
      async (_db: Database, params: Parameters<typeof updateInvoice>[1]) => {
        updateCalls.push(params);
        return { id: INVOICE_ID } as unknown as UpdateInvoiceResult;
      },
    );
    const notifyCreate = mock(async () => ({
      type: "invoice_sent",
      activities: 1,
      emails: { sent: 1, skipped: 0, failed: 0 },
    }));

    const result = await generateAndDeliverInvoice(
      fakeDb,
      { invoiceId: INVOICE_ID, deliveryType: "create_and_send" },
      {
        getInvoiceByIdFn: mock(async () => createInvoiceRecord()),
        renderPdf: mock(async () => Buffer.from("%PDF-1.4")),
        uploadPdf: mock(async () => {}),
        updateInvoiceFn: updateInvoiceFn as unknown as typeof updateInvoice,
        createNotifications: () => ({
          create: notifyCreate as unknown as NotificationsCreate,
        }),
      },
    );

    expect(result.emailSent).toBe(true);
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[1]).toMatchObject({
      id: INVOICE_ID,
      teamId: TEAM_ID,
      status: "unpaid",
      sentTo: "billing@acme.test",
      sentAt: expect.any(String),
    });
  });

  test("marks uploaded invoice PDF document as completed in vault with title, summary, and metadata", async () => {
    const updateDocumentByFileNameFn = mock(async () => ({
      id: "doc-1",
    }));
    const updateInvoiceFn = mock(
      async () => ({ id: INVOICE_ID }) as unknown as UpdateInvoiceResult,
    );
    const pdfBuffer = Buffer.from("%PDF-1.4 sample invoice");

    await generateAndDeliverInvoice(
      fakeDb,
      { invoiceId: INVOICE_ID, deliveryType: "create" },
      {
        getInvoiceByIdFn: mock(async () =>
          createInvoiceRecord({
            issueDate: "2026-06-15T00:00:00.000Z",
          }),
        ),
        renderPdf: mock(async () => pdfBuffer),
        uploadPdf: mock(async () => {}),
        updateInvoiceFn: updateInvoiceFn as unknown as typeof updateInvoice,
        updateDocumentByFileNameFn,
      },
    );

    expect(updateDocumentByFileNameFn).toHaveBeenCalledTimes(1);
    expect(updateDocumentByFileNameFn).toHaveBeenCalledWith(fakeDb, {
      fileName: `${TEAM_ID}/invoices/INV-0042.pdf`,
      teamId: TEAM_ID,
      title: "INV-0042.pdf",
      summary: "Invoice INV-0042 for Acme Corp",
      date: "2026-06-15",
      tag: "invoice",
      processingStatus: "completed",
      metadata: {
        size: pdfBuffer.length,
        mimetype: "application/pdf",
      },
    });
  });
});

describe("sendInvoiceReminder", () => {
  test("throws EMAIL_DELIVERY_FAILED when reminder email fails to send", async () => {
    const notifyCreate = mock(async () => ({
      type: "invoice_reminder_sent",
      activities: 1,
      emails: { sent: 0, skipped: 0, failed: 1 },
    }));

    await expect(
      sendInvoiceReminder(
        fakeDb,
        { invoiceId: INVOICE_ID },
        {
          getInvoiceByIdFn: mock(async () => createInvoiceRecord()),
          createNotifications: () => ({
            create: notifyCreate as unknown as NotificationsCreate,
          }),
        },
      ),
    ).rejects.toThrow(InvoiceDeliveryError);
  });
});
