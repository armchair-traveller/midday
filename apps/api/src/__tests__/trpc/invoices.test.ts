import { beforeEach, describe, expect, test } from "bun:test";
// Import after mocking (mocks are set up via preload)
import { createCallerFactory } from "../../trpc/init";
import { invoiceRouter } from "../../trpc/routers/invoice";
import {
  createInvoicesListResponse,
  createMinimalInvoiceResponse,
  createPaidInvoiceResponse,
  createValidInvoiceResponse,
} from "../factories/invoice";
import { createTestContext } from "../helpers/test-context";
import { mocks } from "../setup";

const INVOICE_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";

// Create a test caller
const createCaller = createCallerFactory(invoiceRouter);

describe("tRPC: invoice.get", () => {
  beforeEach(() => {
    mocks.getInvoices.mockReset();
    mocks.getInvoices.mockImplementation(() => createInvoicesListResponse());
  });

  test("returns invoices list", async () => {
    mocks.getInvoices.mockImplementation(() =>
      createInvoicesListResponse([createValidInvoiceResponse()]),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.get({});

    expect(result.data).toHaveLength(1);
    expect(result.meta.hasNextPage).toBe(false);
  });

  test("handles minimal invoice data", async () => {
    mocks.getInvoices.mockImplementation(() =>
      createInvoicesListResponse([createMinimalInvoiceResponse()]),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.get({});

    expect(result.data[0]!.vat).toBeNull();
  });

  test("handles empty list", async () => {
    mocks.getInvoices.mockImplementation(() => createInvoicesListResponse([]));

    const caller = createCaller(createTestContext());
    const result = await caller.get({});

    expect(result.data).toEqual([]);
  });

  test("filters by status", async () => {
    mocks.getInvoices.mockImplementation(() => createInvoicesListResponse([]));

    const caller = createCaller(createTestContext());
    await caller.get({ statuses: ["paid"] });

    // Just verify the mock was called - the status filtering happens in the DB
    expect(mocks.getInvoices).toHaveBeenCalled();
  });

  test("handles paid invoices", async () => {
    mocks.getInvoices.mockImplementation(() =>
      createInvoicesListResponse([createPaidInvoiceResponse()]),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.get({});

    expect(result.data[0]!.status).toBe("paid");
  });
});

describe("tRPC: invoice.getById", () => {
  beforeEach(() => {
    mocks.getInvoiceById.mockReset();
  });

  test("returns single invoice", async () => {
    mocks.getInvoiceById.mockImplementation(() => createValidInvoiceResponse());

    const caller = createCaller(createTestContext());
    const result = await caller.getById({
      id: "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    });

    expect(result?.id).toBe("a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
  });

  test("returns null for non-existent invoice", async () => {
    mocks.getInvoiceById.mockImplementation(() => null);

    const caller = createCaller(createTestContext());
    const result = await caller.getById({
      id: "b2c3d4e5-6f7a-4b8c-9d0e-1f2a3b4c5d6e",
    });

    expect(result).toBeNull();
  });

  test("passes correct parameters to DB query", async () => {
    mocks.getInvoiceById.mockImplementation(() => createValidInvoiceResponse());

    const caller = createCaller(createTestContext());
    await caller.getById({ id: "c3d4e5f6-7a8b-4c9d-0e1f-2a3b4c5d6e7f" });

    expect(mocks.getInvoiceById).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: "c3d4e5f6-7a8b-4c9d-0e1f-2a3b4c5d6e7f",
        teamId: "test-team-id",
      }),
    );
  });
});

describe("tRPC: invoice.getInvoiceByToken (public)", () => {
  beforeEach(() => {
    mocks.getInvoiceById.mockReset();
    mocks.verifyInvoiceToken.mockReset();
    mocks.verifyInvoiceToken.mockImplementation(() => ({
      id: INVOICE_ID,
      teamId: "test-team-id",
    }));
  });

  test("returns invoice for a valid token", async () => {
    mocks.getInvoiceById.mockImplementation(() => createValidInvoiceResponse());

    const caller = createCaller(createTestContext());
    const result = await caller.getInvoiceByToken({ token: "valid-token" });

    expect(result).toBeDefined();
    expect(mocks.getInvoiceById).toHaveBeenCalledWith(expect.anything(), {
      id: INVOICE_ID,
    });
  });

  test("throws NOT_FOUND (not 500) when token verification fails", async () => {
    mocks.verifyInvoiceToken.mockImplementation(() =>
      Promise.reject(new Error("Invalid Compact JWS")),
    );

    const caller = createCaller(createTestContext());
    await expect(
      caller.getInvoiceByToken({ token: "invalid-token" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mocks.getInvoiceById).not.toHaveBeenCalled();
  });

  test("throws NOT_FOUND when token has malformed percent-encoding", async () => {
    const caller = createCaller(createTestContext());
    await expect(
      caller.getInvoiceByToken({ token: "%E0%A4%A" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mocks.getInvoiceById).not.toHaveBeenCalled();
  });

  test("throws NOT_FOUND when token payload lacks a valid string id", async () => {
    mocks.verifyInvoiceToken.mockImplementation(() => ({ id: "   " }));

    const caller = createCaller(createTestContext());
    await expect(
      caller.getInvoiceByToken({ token: "token-without-id" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mocks.getInvoiceById).not.toHaveBeenCalled();
  });
});

describe("tRPC: invoice.delete", () => {
  beforeEach(() => {
    mocks.deleteInvoice.mockReset();
    mocks.deleteInvoice.mockImplementation(() => ({
      id: "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    }));
  });

  test("deletes invoice successfully", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.delete({
      id: "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    });

    expect(result).toBeDefined();
  });

  test("passes teamId to DB query", async () => {
    const caller = createCaller(createTestContext());
    await caller.delete({ id: "d4e5f6a7-8b9c-4d0e-1f2a-3b4c5d6e7f8a" });

    expect(mocks.deleteInvoice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        teamId: "test-team-id",
      }),
    );
  });

  test("throws BAD_REQUEST when deleting a non-draft/non-canceled invoice", async () => {
    const err = Object.assign(
      new Error(
        'Cannot delete invoice with status "paid". Only draft or canceled invoices can be deleted.',
      ),
      { name: "InvoiceDeleteError", code: "INVALID_STATUS" },
    );
    mocks.deleteInvoice.mockImplementation(() => Promise.reject(err));

    const caller = createCaller(createTestContext());
    await expect(
      caller.delete({ id: "d4e5f6a7-8b9c-4d0e-1f2a-3b4c5d6e7f8a" }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("paid"),
    });
  });

  test("throws NOT_FOUND when invoice to delete does not exist", async () => {
    const err = Object.assign(new Error("Invoice not found"), {
      name: "InvoiceDeleteError",
      code: "NOT_FOUND",
    });
    mocks.deleteInvoice.mockImplementation(() => Promise.reject(err));

    const caller = createCaller(createTestContext());
    await expect(
      caller.delete({ id: "d4e5f6a7-8b9c-4d0e-1f2a-3b4c5d6e7f8a" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("tRPC: invoice.invoiceSummary", () => {
  beforeEach(() => {
    mocks.getInvoiceSummary.mockReset();
    mocks.getInvoiceSummary.mockImplementation(() => ({
      totalAmount: 10000,
      invoiceCount: 5,
      currency: "USD",
    }));
  });

  test("returns invoice summary", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.invoiceSummary();

    expect(result.totalAmount).toBeDefined();
    expect(result.invoiceCount).toBeDefined();
    expect(result.currency).toBeDefined();
  });

  test("passes statuses to DB query", async () => {
    const caller = createCaller(createTestContext());
    await caller.invoiceSummary({ statuses: ["paid"] });

    expect(mocks.getInvoiceSummary).toHaveBeenCalled();
  });
});

describe("tRPC: invoice.searchInvoiceNumber", () => {
  beforeEach(() => {
    mocks.searchInvoiceNumber.mockReset();
    mocks.searchInvoiceNumber.mockImplementation(() => []);
  });

  test("searches for invoice numbers", async () => {
    mocks.searchInvoiceNumber.mockImplementation(() => [
      { invoiceNumber: "INV-001" },
      { invoiceNumber: "INV-002" },
    ]);

    const caller = createCaller(createTestContext());
    const result = await caller.searchInvoiceNumber({ query: "INV" });

    expect(result).toHaveLength(2);
  });

  test("returns empty array for no matches", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.searchInvoiceNumber({ query: "NONEXISTENT" });

    expect(result).toHaveLength(0);
  });
});

describe("tRPC: invoice.update", () => {
  beforeEach(() => {
    mocks.updateInvoice.mockReset();
    mocks.updateInvoice.mockImplementation(() => ({
      id: INVOICE_ID,
      status: "paid",
    }));
  });

  test("updates invoice via updateInvoice", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.update({
      id: INVOICE_ID,
      status: "paid",
    });

    expect(result).toMatchObject({ id: INVOICE_ID, status: "paid" });
    expect(mocks.updateInvoice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: INVOICE_ID,
        teamId: "test-team-id",
        userId: "test-user-id",
        status: "paid",
      }),
    );
  });
});

describe("tRPC: invoice.draft", () => {
  beforeEach(() => {
    mocks.draftInvoice.mockReset();
    mocks.getNextInvoiceNumber.mockReset();
    mocks.getNextInvoiceNumber.mockImplementation(() => "INV-NEXT");
    mocks.draftInvoice.mockImplementation((_, args: { id: string }) => ({
      id: args.id,
      invoiceNumber: "INV-NEXT",
    }));
  });

  test("saves draft with line items and calls draftInvoice", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.draft({
      id: INVOICE_ID,
      dueDate: "2026-06-30T23:59:59.000Z",
      issueDate: "2026-06-01T00:00:00.000Z",
      template: {},
      lineItems: [{ name: "Consulting", quantity: 2, price: 150, vat: 0 }],
    });

    expect(result).toMatchObject({ id: INVOICE_ID });
    expect(mocks.draftInvoice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: INVOICE_ID,
        teamId: "test-team-id",
        userId: "test-user-id",
        invoiceNumber: "INV-NEXT",
        lineItems: expect.arrayContaining([
          expect.objectContaining({
            name: "Consulting",
            quantity: 2,
            price: 150,
          }),
        ]),
      }),
    );
  });
});

describe("tRPC: invoice.create", () => {
  beforeEach(() => {
    mocks.updateInvoice.mockReset();
    mocks.getInvoiceById.mockReset();
    mocks.notificationsCreate.mockReset();
    mocks.notificationsCreate.mockImplementation(
      (
        type: string,
        _teamId: string,
        _payload: unknown,
        options?: { sendEmail?: boolean },
      ) =>
        Promise.resolve({
          type,
          activities: 1,
          emails: { sent: options?.sendEmail ? 1 : 0, skipped: 0, failed: 0 },
        }),
    );
    mocks.updateInvoice.mockImplementation(() => ({
      id: INVOICE_ID,
      invoiceNumber: "INV-100",
    }));
    mocks.getInvoiceById.mockImplementation(() => ({
      id: INVOICE_ID,
      teamId: "test-team-id",
      invoiceNumber: "INV-100",
      token: "test-token",
      status: "draft",
      template: { includePdf: false },
      customer: { name: "Acme Corp", email: "billing@acme.test" },
      team: { email: "owner@example.test" },
      user: { email: "owner@example.test" },
    }));
  });

  test("finalizes draft inline: generates PDF and updates invoice to unpaid", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.create({
      id: INVOICE_ID,
      deliveryType: "create",
    });

    expect(result).toMatchObject({ id: INVOICE_ID, invoiceNumber: "INV-100" });
    expect(mocks.updateInvoice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: INVOICE_ID,
        status: "unpaid",
        teamId: "test-team-id",
        userId: "test-user-id",
      }),
    );
    expect(mocks.getInvoiceById).toHaveBeenCalledWith(expect.anything(), {
      id: INVOICE_ID,
      teamId: "test-team-id",
    });
    expect(mocks.getInvoiceById).toHaveBeenCalledWith(expect.anything(), {
      id: INVOICE_ID,
    });
  });

  test("rejects create_and_send with BAD_REQUEST when customer email is missing BEFORE mutating status", async () => {
    mocks.getInvoiceById.mockImplementation(() => ({
      id: INVOICE_ID,
      teamId: "test-team-id",
      invoiceNumber: "INV-100",
      token: "test-token",
      status: "draft",
      template: { includePdf: false },
      customer: { name: "Acme Corp", email: "", billingEmail: null },
      team: { email: "owner@example.test" },
      user: { email: "owner@example.test" },
    }));

    const caller = createCaller(createTestContext());
    await expect(
      caller.create({
        id: INVOICE_ID,
        deliveryType: "create_and_send",
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Customer email is required to send this invoice",
    });

    expect(mocks.updateInvoice).not.toHaveBeenCalled();
    expect(mocks.notificationsCreate).not.toHaveBeenCalled();
  });

  test("does NOT flip status to unpaid or write sentAt when Resend delivery fails", async () => {
    mocks.notificationsCreate.mockImplementation(() =>
      Promise.resolve({
        type: "invoice_sent",
        activities: 1,
        emails: { sent: 0, skipped: 0, failed: 1 },
      }),
    );

    const caller = createCaller(createTestContext());
    await expect(
      caller.create({
        id: INVOICE_ID,
        deliveryType: "create_and_send",
      }),
    ).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message:
        "Failed to send invoice email. Please check your email settings and try again.",
    });

    // Only filePath/fileSize update ran; neither sentAt/sentTo nor status="unpaid" was written
    for (const call of mocks.updateInvoice.mock.calls) {
      const updateArgs = call[1] as Record<string, unknown>;
      expect(updateArgs.status).toBeUndefined();
      expect(updateArgs.sentAt).toBeUndefined();
      expect(updateArgs.sentTo).toBeUndefined();
    }
  });

  test("sends email and marks sentTo/sentAt/unpaid when Resend succeeds", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.create({
      id: INVOICE_ID,
      deliveryType: "create_and_send",
    });

    expect(result).toMatchObject({ id: INVOICE_ID, invoiceNumber: "INV-100" });
    expect(mocks.notificationsCreate).toHaveBeenCalledTimes(1);
    expect(mocks.updateInvoice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: INVOICE_ID,
        teamId: "test-team-id",
        status: "unpaid",
        sentTo: "billing@acme.test",
        sentAt: expect.any(String),
      }),
    );
  });

  test("rejects scheduled delivery with BAD_REQUEST when customer email is missing", async () => {
    mocks.getInvoiceById.mockImplementation(() => ({
      id: INVOICE_ID,
      teamId: "test-team-id",
      invoiceNumber: "INV-100",
      token: "test-token",
      status: "draft",
      template: { includePdf: false },
      customer: { name: "Acme Corp", email: "", billingEmail: null },
      team: { email: "owner@example.test" },
      user: { email: "owner@example.test" },
    }));

    const caller = createCaller(createTestContext());
    await expect(
      caller.create({
        id: INVOICE_ID,
        deliveryType: "scheduled",
        scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Customer email is required to send this invoice",
    });

    expect(mocks.updateInvoice).not.toHaveBeenCalled();
  });
});

describe("tRPC: invoice.createFromTracker", () => {
  const PROJECT_ID = "c1c2c3c4-d5d6-4789-a012-345678901234";
  const CUSTOMER_ID = "d1d2d3d4-e5e6-4789-a012-345678901234";

  beforeEach(() => {
    mocks.getTrackerProjectById.mockReset();
    mocks.getTrackerRecordsByRange.mockReset();
    mocks.getNextInvoiceNumber.mockReset();
    mocks.getInvoiceTemplate.mockReset();
    mocks.getTeamById.mockReset();
    mocks.getCustomerById.mockReset();
    mocks.getUserById.mockReset();
    mocks.draftInvoice.mockReset();
  });

  test("preserves tracker project currency over default template currency and passes raw TipTap customerDetails object", async () => {
    mocks.getTrackerProjectById.mockImplementation(() => ({
      id: PROJECT_ID,
      name: "Design Sprint",
      billable: true,
      rate: 150,
      currency: "EUR",
      customerId: CUSTOMER_ID,
    }));
    mocks.getTrackerRecordsByRange.mockImplementation(() => ({
      result: {
        "2026-06-01": [{ duration: 7200 }],
      },
    }));
    mocks.getNextInvoiceNumber.mockImplementation(() => "INV-TRK-1");
    mocks.getInvoiceTemplate.mockImplementation(() => ({
      currency: "USD",
      dateFormat: "yyyy-MM-dd",
      paymentTermsDays: 14,
      fromDetails: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Studio" }] },
        ],
      },
      paymentDetails: null,
    }));
    mocks.getTeamById.mockImplementation(() => ({
      id: "test-team-id",
      baseCurrency: "USD",
    }));
    mocks.getCustomerById.mockImplementation(() => ({
      id: CUSTOMER_ID,
      name: "Euro Client",
      email: "eu@client.test",
    }));
    mocks.getUserById.mockImplementation(() => ({
      dateFormat: "yyyy-MM-dd",
    }));
    mocks.draftInvoice.mockImplementation((_, args: Record<string, unknown>) =>
      Promise.resolve(args),
    );

    const caller = createCaller(createTestContext());
    await caller.createFromTracker({
      projectId: PROJECT_ID,
      dateFrom: "2026-06-01",
      dateTo: "2026-06-07",
    });

    expect(mocks.draftInvoice).toHaveBeenCalledTimes(1);
    const draftArgs = mocks.draftInvoice.mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;
    expect(draftArgs.currency).toBe("EUR");
    expect((draftArgs.template as Record<string, unknown>).currency).toBe(
      "EUR",
    );
    // Must be a raw TipTap JSONContent object, never a JSON string
    expect(typeof draftArgs.customerDetails).toBe("object");
    expect(draftArgs.customerDetails).toMatchObject({ type: "doc" });
    expect(typeof draftArgs.fromDetails).toBe("object");
  });
});

describe("tRPC: invoice.duplicate", () => {
  beforeEach(() => {
    mocks.getNextInvoiceNumber.mockReset();
    mocks.duplicateInvoice.mockReset();
    mocks.getNextInvoiceNumber.mockImplementation(() => "INV-DUP");
    mocks.duplicateInvoice.mockImplementation(() => ({
      id: "e1e2e3e4-e5e6-7890-abcd-ef1234567890",
      invoiceNumber: "INV-DUP",
    }));
  });

  test("duplicates invoice with next number", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.duplicate({ id: INVOICE_ID });

    expect(result).toMatchObject({
      id: "e1e2e3e4-e5e6-7890-abcd-ef1234567890",
      invoiceNumber: "INV-DUP",
    });
    expect(mocks.getNextInvoiceNumber).toHaveBeenCalled();
    expect(mocks.duplicateInvoice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: INVOICE_ID,
        teamId: "test-team-id",
        userId: "test-user-id",
        invoiceNumber: "INV-DUP",
      }),
    );
  });
});

describe("tRPC: invoice.defaultSettings", () => {
  beforeEach(() => {
    mocks.getNextInvoiceNumber.mockReset();
    mocks.getInvoiceTemplate.mockReset();
    mocks.getTeamById.mockReset();
    mocks.getUserById.mockReset();
    mocks.getNextInvoiceNumber.mockImplementation(() => "INV-DEFAULT");
    mocks.getInvoiceTemplate.mockImplementation(() => ({
      id: "tmpl-1",
      name: "Default",
      currency: "EUR",
      size: "a4",
    }));
    mocks.getTeamById.mockImplementation(() => ({
      id: "test-team-id",
      baseCurrency: "SEK",
    }));
    mocks.getUserById.mockImplementation(() => ({
      locale: "sv",
      dateFormat: "yyyy-MM-dd",
      timezone: "Europe/Stockholm",
    }));
  });

  test("returns invoice number, template block, and draft defaults", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.defaultSettings();

    expect(result.invoiceNumber).toBe("INV-DEFAULT");
    expect(result.template).toMatchObject({
      currency: "EUR",
      name: "Default",
    });
    expect(result.status).toBe("draft");
    expect(result.lineItems).toEqual([
      { name: "", quantity: 0, price: 0, vat: 0 },
    ]);
    expect(mocks.getNextInvoiceNumber).toHaveBeenCalled();
    expect(mocks.getInvoiceTemplate).toHaveBeenCalled();
    expect(mocks.getTeamById).toHaveBeenCalled();
    expect(mocks.getUserById).toHaveBeenCalled();
  });
});

describe("tRPC: invoice.paymentStatus", () => {
  beforeEach(() => {
    mocks.getPaymentStatus.mockReset();
    mocks.getPaymentStatus.mockImplementation(() => ({
      score: 85,
      paymentStatus: "good",
    }));
  });

  test("returns payment status for team (no input)", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.paymentStatus();

    expect(result).toEqual({ score: 85, paymentStatus: "good" });
    expect(mocks.getPaymentStatus).toHaveBeenCalledWith(
      expect.anything(),
      "test-team-id",
    );
  });
});

describe("tRPC: invoice.mostActiveClient", () => {
  beforeEach(() => {
    mocks.getMostActiveClient.mockReset();
    mocks.getMostActiveClient.mockImplementation(() => ({
      customerId: "cust-1",
      invoiceCount: 10,
    }));
  });

  test("returns most active client", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.mostActiveClient();

    expect(result).toMatchObject({ customerId: "cust-1", invoiceCount: 10 });
    expect(mocks.getMostActiveClient).toHaveBeenCalledWith(expect.anything(), {
      teamId: "test-team-id",
    });
  });
});

describe("tRPC: invoice.inactiveClientsCount", () => {
  beforeEach(() => {
    mocks.getInactiveClientsCount.mockReset();
    mocks.getInactiveClientsCount.mockImplementation(() => 4);
  });

  test("returns inactive client count", async () => {
    const caller = createCaller(createTestContext());
    expect(await caller.inactiveClientsCount()).toBe(4);
    expect(mocks.getInactiveClientsCount).toHaveBeenCalledWith(
      expect.anything(),
      { teamId: "test-team-id" },
    );
  });
});

describe("tRPC: invoice.averageDaysToPayment", () => {
  beforeEach(() => {
    mocks.getAverageDaysToPayment.mockReset();
    mocks.getAverageDaysToPayment.mockImplementation(() => 21);
  });

  test("returns average days to payment", async () => {
    const caller = createCaller(createTestContext());
    expect(await caller.averageDaysToPayment()).toBe(21);
    expect(mocks.getAverageDaysToPayment).toHaveBeenCalledWith(
      expect.anything(),
      { teamId: "test-team-id" },
    );
  });
});

describe("tRPC: invoice.averageInvoiceSize", () => {
  beforeEach(() => {
    mocks.getAverageInvoiceSize.mockReset();
    mocks.getAverageInvoiceSize.mockImplementation(() =>
      Promise.resolve([
        {
          currency: "USD",
          averageAmount: 2500,
          invoiceCount: 10,
        },
      ]),
    );
  });

  test("returns average invoice size", async () => {
    const caller = createCaller(createTestContext());
    expect(await caller.averageInvoiceSize()).toEqual([
      { currency: "USD", averageAmount: 2500, invoiceCount: 10 },
    ]);
    expect(mocks.getAverageInvoiceSize).toHaveBeenCalledWith(
      expect.anything(),
      { teamId: "test-team-id" },
    );
  });
});

describe("tRPC: invoice.topRevenueClient", () => {
  beforeEach(() => {
    mocks.getTopRevenueClient.mockReset();
    mocks.getTopRevenueClient.mockImplementation(() => ({
      customerId: "cust-top",
      amount: 50000,
    }));
  });

  test("returns top revenue client", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.topRevenueClient();

    expect(result).toMatchObject({ customerId: "cust-top", amount: 50000 });
    expect(mocks.getTopRevenueClient).toHaveBeenCalledWith(expect.anything(), {
      teamId: "test-team-id",
    });
  });
});

describe("tRPC: invoice.newCustomersCount", () => {
  beforeEach(() => {
    mocks.getNewCustomersCount.mockReset();
    mocks.getNewCustomersCount.mockImplementation(() => 7);
  });

  test("returns new customers count", async () => {
    const caller = createCaller(createTestContext());
    expect(await caller.newCustomersCount()).toBe(7);
    expect(mocks.getNewCustomersCount).toHaveBeenCalledWith(expect.anything(), {
      teamId: "test-team-id",
    });
  });
});
