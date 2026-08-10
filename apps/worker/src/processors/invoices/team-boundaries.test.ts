import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { NotificationResult } from "@midday/notifications";
import type { Job } from "bullmq";
import type {
  GenerateInvoicePayload,
  ScheduleInvoicePayload,
  SendInvoiceEmailPayload,
  SendInvoiceReminderPayload,
} from "../../schemas/invoices";
import {
  boundaryDb as db,
  getInvoiceById,
  updateInvoice,
} from "../../test-utils/worker-boundary-mocks";

const invoiceId = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
const invoiceTeamId = "7ba7b810-9dad-11d1-80b4-00c04fd430c8";
const mismatchedTeamId = "8ba7b810-9dad-11d1-80b4-00c04fd430c8";
const pdfTemplate = mock(() => Promise.resolve({}));
const renderToBuffer = mock(() => Promise.resolve(Buffer.from("pdf")));
const storageUpload = mock(() => Promise.resolve({ error: null }));
const storageDownload = mock(() => Promise.resolve({ data: null }));
const storageFrom = mock(() => ({
  upload: storageUpload,
  download: storageDownload,
}));
const createClient = mock(() => ({ storage: { from: storageFrom } }));
const successfulNotificationResult = (
  type = "invoice_sent",
): NotificationResult => ({
  type,
  activities: 1,
  emails: { sent: 1, skipped: 0, failed: 0 },
});
const notificationCreate = mock(() =>
  Promise.resolve(successfulNotificationResult()),
);
const invoicesQueueAdd = mock(() => Promise.resolve({ id: "invoice-job" }));
const documentsQueueAdd = mock(() => Promise.resolve({ id: "document-job" }));
const validateStoragePath = mock((path: string[]) => path);

mock.module("@midday/invoice", () => ({
  PdfTemplate: pdfTemplate,
  renderToBuffer,
}));

mock.module("@midday/notifications", () => ({
  Notifications: class {
    create = notificationCreate;
  },
}));

mock.module("@midday/supabase/job", () => ({ createClient }));
mock.module("@midday/utils/storage-path", () => ({ validateStoragePath }));
mock.module("../../queues/documents", () => ({
  documentsQueue: { add: documentsQueueAdd },
}));
mock.module("../../queues/invoices", () => ({
  invoicesQueue: { add: invoicesQueueAdd },
}));

const { GenerateInvoiceProcessor } = await import("./generate-invoice");
const { ScheduleInvoiceProcessor } = await import("./schedule-invoice");
const { SendInvoiceEmailProcessor } = await import("./send-invoice-email");
const { SendInvoiceReminderProcessor } = await import(
  "./send-invoice-reminder"
);

function createJob<T>(data: T): Job<T> {
  return { id: "invoice-boundary-job", data } as Job<T>;
}

function createInvoice() {
  return {
    id: invoiceId,
    teamId: invoiceTeamId,
    invoiceNumber: "INV-001",
    token: "invoice-token",
    amount: 10_000,
    currency: "USD",
    dueDate: "2026-08-30",
    customer: {
      name: "Acme Inc.",
      email: "customer@example.com",
      billingEmail: null,
    },
    user: { email: "owner@example.com" },
    team: { email: "billing@example.com" },
    template: { includePdf: false, sendCopy: false },
  };
}

function replaceLogger(processor: object) {
  const logger = {
    debug: mock(() => undefined),
    error: mock(() => undefined),
    info: mock(() => undefined),
    warn: mock(() => undefined),
  };

  Object.assign(processor, { logger });
  return logger;
}

function loggedMessage(log: ReturnType<typeof mock>, expectedMessage: string) {
  return log.mock.calls.some(([message]) => message === expectedMessage);
}

function expectNoInvoiceSideEffects() {
  expect(pdfTemplate).not.toHaveBeenCalled();
  expect(renderToBuffer).not.toHaveBeenCalled();
  expect(storageFrom).not.toHaveBeenCalled();
  expect(storageUpload).not.toHaveBeenCalled();
  expect(storageDownload).not.toHaveBeenCalled();
  expect(notificationCreate).not.toHaveBeenCalled();
  expect(updateInvoice).not.toHaveBeenCalled();
  expect(invoicesQueueAdd).not.toHaveBeenCalled();
  expect(documentsQueueAdd).not.toHaveBeenCalled();
  expect(validateStoragePath).not.toHaveBeenCalled();
}

beforeEach(() => {
  getInvoiceById.mockReset();
  getInvoiceById.mockImplementation((_db, input) =>
    Promise.resolve(
      input.teamId === invoiceTeamId
        ? { id: invoiceId, teamId: invoiceTeamId }
        : null,
    ),
  );
  updateInvoice.mockReset();
  updateInvoice.mockImplementation(() => Promise.resolve(null));
  pdfTemplate.mockClear();
  renderToBuffer.mockClear();
  storageFrom.mockClear();
  storageUpload.mockClear();
  storageDownload.mockClear();
  notificationCreate.mockReset();
  notificationCreate.mockImplementation(() =>
    Promise.resolve(successfulNotificationResult()),
  );
  invoicesQueueAdd.mockClear();
  documentsQueueAdd.mockClear();
  validateStoragePath.mockClear();
});

describe("invoice processor team boundaries", () => {
  test("generate-invoice rejects a mismatched team before rendering, storage, updates, or downstream jobs", async () => {
    const payload: GenerateInvoicePayload = {
      invoiceId,
      teamId: mismatchedTeamId,
      deliveryType: "create_and_send",
    };

    await expect(
      new GenerateInvoiceProcessor().process(createJob(payload)),
    ).rejects.toThrow(`Invoice not found: ${invoiceId}`);

    expect(getInvoiceById).toHaveBeenCalledWith(db, {
      id: invoiceId,
      teamId: mismatchedTeamId,
    });
    expectNoInvoiceSideEffects();
  });

  test("schedule-invoice ignores a mismatched team before updates or downstream jobs", async () => {
    const payload: ScheduleInvoicePayload = {
      invoiceId,
      teamId: mismatchedTeamId,
    };

    await expect(
      new ScheduleInvoiceProcessor().process(createJob(payload)),
    ).resolves.toBeUndefined();

    expect(getInvoiceById).toHaveBeenCalledWith(db, {
      id: invoiceId,
      teamId: mismatchedTeamId,
    });
    expectNoInvoiceSideEffects();
  });

  test("send-invoice-email rejects a mismatched team before storage, email, or updates", async () => {
    const payload: SendInvoiceEmailPayload = {
      invoiceId,
      teamId: mismatchedTeamId,
    };

    await expect(
      new SendInvoiceEmailProcessor().process(createJob(payload)),
    ).rejects.toThrow(`Invoice not found: ${invoiceId}`);

    expect(getInvoiceById).toHaveBeenCalledWith(db, {
      id: invoiceId,
      teamId: mismatchedTeamId,
    });
    expectNoInvoiceSideEffects();
  });

  test("send-invoice-reminder rejects a mismatched team before email", async () => {
    const payload: SendInvoiceReminderPayload = {
      invoiceId,
      teamId: mismatchedTeamId,
    };

    await expect(
      new SendInvoiceReminderProcessor().process(createJob(payload)),
    ).rejects.toThrow(`Invoice not found: ${invoiceId}`);

    expect(getInvoiceById).toHaveBeenCalledWith(db, {
      id: invoiceId,
      teamId: mismatchedTeamId,
    });
    expectNoInvoiceSideEffects();
  });
});

describe("invoice email delivery results", () => {
  test("send-invoice-email fails a no-key/error result without marking the invoice sent", async () => {
    getInvoiceById.mockResolvedValueOnce(createInvoice());
    notificationCreate.mockResolvedValueOnce({
      type: "invoice_sent",
      activities: 1,
      emails: { sent: 0, skipped: 0, failed: 1 },
    });
    const processor = new SendInvoiceEmailProcessor();
    const logger = replaceLogger(processor);

    await expect(
      processor.process(createJob({ invoiceId, teamId: invoiceTeamId })),
    ).rejects.toThrow("Invoice email failed to send");

    expect(updateInvoice).not.toHaveBeenCalled();
    expect(loggedMessage(logger.debug, "Invoice email sent")).toBe(false);
    expect(loggedMessage(logger.info, "Send invoice email completed")).toBe(
      false,
    );
  });

  test("send-invoice-email marks the invoice sent after one successful delivery", async () => {
    getInvoiceById.mockResolvedValueOnce(createInvoice());
    updateInvoice.mockResolvedValueOnce({ id: invoiceId });
    const processor = new SendInvoiceEmailProcessor();
    const logger = replaceLogger(processor);

    await expect(
      processor.process(createJob({ invoiceId, teamId: invoiceTeamId })),
    ).resolves.toBeUndefined();

    expect(updateInvoice).toHaveBeenCalledWith(db, {
      id: invoiceId,
      teamId: invoiceTeamId,
      status: "unpaid",
      sentTo: "customer@example.com",
      sentAt: expect.any(String),
    });
    expect(loggedMessage(logger.debug, "Invoice email sent")).toBe(true);
    expect(loggedMessage(logger.info, "Send invoice email completed")).toBe(
      true,
    );
  });

  test("send-invoice-reminder fails a no-key/error result without claiming success", async () => {
    getInvoiceById.mockResolvedValueOnce(createInvoice());
    notificationCreate.mockResolvedValueOnce({
      type: "invoice_reminder_sent",
      activities: 1,
      emails: { sent: 0, skipped: 0, failed: 1 },
    });
    const processor = new SendInvoiceReminderProcessor();
    const logger = replaceLogger(processor);

    await expect(
      processor.process(createJob({ invoiceId, teamId: invoiceTeamId })),
    ).rejects.toThrow("Invoice reminder email failed to send");

    expect(loggedMessage(logger.info, "Invoice reminder email sent")).toBe(
      false,
    );
  });

  test("send-invoice-reminder claims success after one successful delivery", async () => {
    getInvoiceById.mockResolvedValueOnce(createInvoice());
    notificationCreate.mockResolvedValueOnce(
      successfulNotificationResult("invoice_reminder_sent"),
    );
    const processor = new SendInvoiceReminderProcessor();
    const logger = replaceLogger(processor);

    await expect(
      processor.process(createJob({ invoiceId, teamId: invoiceTeamId })),
    ).resolves.toBeUndefined();

    expect(loggedMessage(logger.info, "Invoice reminder email sent")).toBe(
      true,
    );
  });
});
