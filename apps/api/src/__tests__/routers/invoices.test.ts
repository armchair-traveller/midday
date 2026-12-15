import { beforeEach, describe, expect, test } from "bun:test";
import { invoicesRouter } from "../../rest/routers/invoices";
import { createTestApp } from "../helpers";
import { mocks } from "../setup";

// Type for response JSON
interface InvoiceListResponse {
  data: Array<{
    id: string;
    [key: string]: unknown;
  }>;
  meta: {
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    cursor: string | null;
  };
}

interface InvoiceResponse {
  id: string;
  [key: string]: unknown;
}

function createApp() {
  const app = createTestApp();
  app.route("/invoices", invoicesRouter);
  return app;
}

// Create a valid invoice response that matches the full schema
function createValidInvoiceForRest() {
  return {
    id: "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    status: "draft",
    dueDate: "2024-05-31T00:00:00.000Z",
    issueDate: "2024-05-01T00:00:00.000Z",
    invoiceNumber: "INV-001",
    amount: 1000,
    currency: "USD",
    customer: {
      id: "b2c3d4e5-6f7a-4b8c-9d0e-1f2a3b4c5d6e",
      name: "Acme Corp",
      website: null,
      email: "billing@acme.com",
    },
    paidAt: null,
    reminderSentAt: null,
    note: null,
    vat: null,
    tax: null,
    discount: null,
    subtotal: 1000,
    viewedAt: null,
    customerName: "Acme Corp",
    sentTo: null,
    sentAt: null,
    createdAt: "2024-05-01T00:00:00.000Z",
    updatedAt: "2024-05-01T00:00:00.000Z",
    token: "test-token",
    lineItems: [{ id: "line-1", name: "Service", quantity: 1, price: 1000 }],
  };
}

describe("REST: GET /invoices", () => {
  const app = createApp();

  beforeEach(() => {
    mocks.getInvoices.mockReset();
  });

  test("returns 200 with valid invoice data", async () => {
    mocks.getInvoices.mockImplementation(() => ({
      data: [createValidInvoiceForRest()],
      meta: { cursor: null, hasNextPage: false, hasPreviousPage: false },
    }));

    const res = await app.request("/invoices");

    expect(res.status).toBe(200);
    const json = (await res.json()) as InvoiceListResponse;
    expect(json.data).toHaveLength(1);
    expect(json.meta.hasNextPage).toBe(false);
  });

  test("handles empty invoice list", async () => {
    mocks.getInvoices.mockImplementation(() => ({
      data: [],
      meta: { cursor: null, hasNextPage: false, hasPreviousPage: false },
    }));

    const res = await app.request("/invoices");

    expect(res.status).toBe(200);
    const json = (await res.json()) as InvoiceListResponse;
    expect(json.data).toEqual([]);
  });

  test("handles pagination metadata", async () => {
    mocks.getInvoices.mockImplementation(() => ({
      data: [createValidInvoiceForRest()],
      meta: {
        cursor: "next-cursor",
        hasNextPage: true,
        hasPreviousPage: false,
      },
    }));

    const res = await app.request("/invoices");

    expect(res.status).toBe(200);
    const json = (await res.json()) as InvoiceListResponse;
    expect(json.meta.hasNextPage).toBe(true);
    expect(json.meta.cursor).toBe("next-cursor");
  });

  test("calls DB query with team ID", async () => {
    mocks.getInvoices.mockImplementation(() => ({
      data: [],
      meta: { cursor: null, hasNextPage: false, hasPreviousPage: false },
    }));

    await app.request("/invoices?pageSize=10");

    expect(mocks.getInvoices).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        teamId: "test-team-id",
        pageSize: 10,
      }),
    );
  });
});

describe("REST: DELETE /invoices/:id", () => {
  const app = createApp();

  beforeEach(() => {
    mocks.deleteInvoice.mockReset();
    mocks.deleteInvoice.mockImplementation(() => ({
      id: "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    }));
  });

  test("deletes invoice successfully", async () => {
    const res = await app.request(
      "/invoices/a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      {
        method: "DELETE",
      },
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as InvoiceResponse;
    expect(json.id).toBe("a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
  });

  test("calls DB with correct parameters", async () => {
    await app.request("/invoices/a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d", {
      method: "DELETE",
    });

    expect(mocks.deleteInvoice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
        teamId: "test-team-id",
      }),
    );
  });

  test("returns 400 when attempting to delete a paid invoice", async () => {
    const err = Object.assign(
      new Error(
        'Cannot delete invoice with status "paid". Only draft or canceled invoices can be deleted.',
      ),
      { name: "InvoiceDeleteError", code: "INVALID_STATUS" },
    );
    mocks.deleteInvoice.mockImplementation(() => Promise.reject(err));

    const res = await app.request(
      "/invoices/a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      { method: "DELETE" },
    );

    expect(res.status).toBe(400);
  });
});

describe("REST: POST /invoices", () => {
  const app = createApp();
  const CUSTOMER_ID = "b2c3d4e5-6f7a-4b8c-9d0e-1f2a3b4c5d6e";

  beforeEach(() => {
    mocks.getInvoiceTemplate.mockReset();
    mocks.getCustomerById.mockReset();
    mocks.getNextInvoiceNumber.mockReset();
    mocks.draftInvoice.mockReset();
    mocks.getInvoiceById.mockReset();
    mocks.updateInvoice.mockReset();
  });

  test("passes raw TipTap object for customerDetails (not double-stringified JSON) to draftInvoice", async () => {
    mocks.getInvoiceTemplate.mockImplementation(() => ({
      paymentTermsDays: 30,
    }));
    mocks.getNextInvoiceNumber.mockImplementation(() => "INV-REST-1");
    mocks.getCustomerById.mockImplementation(() => ({
      id: CUSTOMER_ID,
      name: "Acme Corp",
      email: "billing@acme.test",
    }));
    const validInvoice = {
      ...createValidInvoiceForRest(),
      id: "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      status: "scheduled",
      template: { currency: "USD" },
      customerDetails: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Acme Corp" }] },
        ],
      },
      paymentDetails: null,
      fromDetails: null,
      noteDetails: null,
      topBlock: null,
      bottomBlock: null,
      filePath: null,
      fileSize: null,
      internalNote: null,
      scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
    };
    mocks.draftInvoice.mockImplementation(() => Promise.resolve(validInvoice));
    mocks.updateInvoice.mockImplementation(() => Promise.resolve(validInvoice));

    const res = await app.request("/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerId: CUSTOMER_ID,
        template: { currency: "USD" },
        deliveryType: "scheduled",
        scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    });

    expect(res.status).toBe(201);
    expect(mocks.draftInvoice).toHaveBeenCalledTimes(1);
    const draftArgs = mocks.draftInvoice.mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;
    expect(typeof draftArgs.customerDetails).toBe("object");
    expect(draftArgs.customerDetails).toMatchObject({ type: "doc" });
  });

  test("rejects scheduled invoice creation with 400 when customer has no email", async () => {
    mocks.getInvoiceTemplate.mockImplementation(() => ({
      paymentTermsDays: 30,
    }));
    mocks.getNextInvoiceNumber.mockImplementation(() => "INV-REST-2");
    mocks.getCustomerById.mockImplementation(() => ({
      id: CUSTOMER_ID,
      name: "No Email Corp",
      email: "",
      billingEmail: null,
    }));

    const res = await app.request("/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerId: CUSTOMER_ID,
        template: { currency: "USD" },
        deliveryType: "scheduled",
        scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    });

    expect(res.status).toBe(400);
    expect(mocks.draftInvoice).not.toHaveBeenCalled();
  });
});
