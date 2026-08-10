import { beforeEach, describe, expect, mock, test } from "bun:test";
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
const notificationCreate = mock(() => Promise.resolve(undefined));
const invoicesQueueAdd = mock(() => Promise.resolve({ id: "invoice-job" }));
const documentsQueueAdd = mock(() => Promise.resolve({ id: "document-job" }));
const validateStoragePath = mock((path: string[]) => path);

mock.module("@midday/invoice", () => ({
  PdfTemplate: pdfTemplate,
  renderToBuffer,
}));

mock.module("@midday/job-client", () => ({
  decodeJobId: mock(() => ({ jobId: "scheduled-job" })),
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

describe("invoice processor team boundaries", () => {
  beforeEach(() => {
    getInvoiceById.mockReset();
    getInvoiceById.mockImplementation((_db, input) =>
      Promise.resolve(
        input.teamId === invoiceTeamId
          ? { id: invoiceId, teamId: invoiceTeamId }
          : null,
      ),
    );
    updateInvoice.mockClear();
    pdfTemplate.mockClear();
    renderToBuffer.mockClear();
    storageFrom.mockClear();
    storageUpload.mockClear();
    storageDownload.mockClear();
    notificationCreate.mockClear();
    invoicesQueueAdd.mockClear();
    documentsQueueAdd.mockClear();
    validateStoragePath.mockClear();
  });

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
