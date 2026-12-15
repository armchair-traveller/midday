import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { Database } from "@midday/db/client";
import { Hono } from "hono";
import { createCronRouter } from "../rest/routers/cron";
import {
  type InvoiceCronSummary,
  type InvoiceSweepDeps,
  runOverdueInvoicesSweep,
  runRecurringInvoicesSweep,
  runScheduledInvoicesSweep,
} from "../services/invoices";

describe("REST: GET /cron/invoices auth", () => {
  const savedCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    delete process.env.CRON_SECRET;
  });

  afterEach(() => {
    if (savedCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = savedCronSecret;
    }
  });

  function createTestCronApp(
    runSweeps = mock(
      async (): Promise<InvoiceCronSummary> => ({
        scheduled: { processed: 1, skipped: 0, failed: 0 },
        recurring: { processed: 0, skipped: 0, failed: 0 },
        upcoming: { processed: 0, skipped: 0, failed: 0 },
        overdue: { processed: 2, skipped: 1, failed: 0 },
        errors: [],
      }),
    ),
    syncRates = mock(async () => ({
      updated: 42,
      provider: "open-er-api",
    })),
  ) {
    const app = new Hono();
    app.route("/cron", createCronRouter({ runSweeps, syncRates }));
    return { app, runSweeps, syncRates };
  }

  test("returns 500 fail-closed when CRON_SECRET is unset", async () => {
    const { app, runSweeps, syncRates } = createTestCronApp();

    const res = await app.request("/cron/invoices", {
      headers: { Authorization: "Bearer anything" },
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "CRON_SECRET is not configured",
    });
    expect(runSweeps).not.toHaveBeenCalled();
    expect(syncRates).not.toHaveBeenCalled();
  });

  test("returns 401 when Authorization header is missing", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";
    const { app, runSweeps, syncRates } = createTestCronApp();

    const res = await app.request("/cron/invoices");

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(runSweeps).not.toHaveBeenCalled();
    expect(syncRates).not.toHaveBeenCalled();
  });

  test("returns 401 when Bearer token does not match CRON_SECRET", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";
    const { app, runSweeps, syncRates } = createTestCronApp();

    const res = await app.request("/cron/invoices", {
      headers: { Authorization: "Bearer wrong-token" },
    });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(runSweeps).not.toHaveBeenCalled();
    expect(syncRates).not.toHaveBeenCalled();
  });

  test("returns 200 and runs sweeps + daily FX sync on valid CRON_SECRET", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";
    const { app, runSweeps, syncRates } = createTestCronApp();

    const res = await app.request("/cron/invoices", {
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });

    expect(res.status).toBe(200);
    expect(runSweeps).toHaveBeenCalledTimes(1);
    expect(syncRates).toHaveBeenCalledTimes(1);
    expect(await res.json()).toEqual({
      scheduled: { processed: 1, skipped: 0, failed: 0 },
      recurring: { processed: 0, skipped: 0, failed: 0 },
      upcoming: { processed: 0, skipped: 0, failed: 0 },
      overdue: { processed: 2, skipped: 1, failed: 0 },
      errors: [],
      exchangeRates: { updated: 42 },
    });
  });

  test("still returns 200 with invoice sweep results if FX rate sync fails", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";
    const failingSyncRates = mock(async () => {
      throw new Error("FX upstream unavailable");
    });
    const { app, runSweeps } = createTestCronApp(undefined, failingSyncRates);

    const res = await app.request("/cron/invoices", {
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });

    expect(res.status).toBe(200);
    expect(runSweeps).toHaveBeenCalledTimes(1);
    expect(failingSyncRates).toHaveBeenCalledTimes(1);
    expect(await res.json()).toEqual({
      scheduled: { processed: 1, skipped: 0, failed: 0 },
      recurring: { processed: 0, skipped: 0, failed: 0 },
      upcoming: { processed: 0, skipped: 0, failed: 0 },
      overdue: { processed: 2, skipped: 1, failed: 0 },
      errors: [],
      exchangeRates: { updated: 0, error: "FX upstream unavailable" },
    });
  });
});

describe("Invoice Cron Sweeps", () => {
  const savedInvoiceJwtSecret = process.env.INVOICE_JWT_SECRET;

  beforeEach(() => {
    process.env.INVOICE_JWT_SECRET =
      savedInvoiceJwtSecret ?? "test-invoice-jwt-secret";
  });

  afterEach(() => {
    if (savedInvoiceJwtSecret === undefined) {
      delete process.env.INVOICE_JWT_SECRET;
    } else {
      process.env.INVOICE_JWT_SECRET = savedInvoiceJwtSecret;
    }
  });

  test("runScheduledInvoicesSweep claims due scheduled invoices, delivers each, and rolls back failed deliveries", async () => {
    const execute = mock(async () => ({
      rows: [
        { id: "inv-due-1", team_id: "team-1" },
        { id: "inv-due-2", team_id: "team-1" },
      ],
    }));
    const fakeDb = { execute } as unknown as Database;

    const deliverInvoice = mock(
      async (_db: Database, input: { invoiceId: string }) => {
        if (input.invoiceId === "inv-due-2") {
          throw new Error("Resend not configured");
        }
        return {
          invoiceId: input.invoiceId,
          filename: `${input.invoiceId}.pdf`,
          fullPath: `team-1/invoices/${input.invoiceId}.pdf`,
          fileSize: 128,
          emailSent: true,
        };
      },
    );
    const rollbackScheduledInvoiceFn = mock(async () => ({
      id: "inv-due-2",
    })) as unknown as NonNullable<
      InvoiceSweepDeps["rollbackScheduledInvoiceFn"]
    >;

    const result = await runScheduledInvoicesSweep(fakeDb, {
      deliverInvoice,
      rollbackScheduledInvoiceFn,
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(deliverInvoice).toHaveBeenCalledTimes(2);
    expect(deliverInvoice).toHaveBeenCalledWith(fakeDb, {
      invoiceId: "inv-due-1",
      deliveryType: "create_and_send",
    });
    expect(rollbackScheduledInvoiceFn).toHaveBeenCalledTimes(1);
    expect(rollbackScheduledInvoiceFn).toHaveBeenCalledWith(fakeDb, {
      id: "inv-due-2",
      teamId: "team-1",
    });
    expect(result.counts).toEqual({ processed: 1, skipped: 0, failed: 1 });
    expect(result.errors).toEqual([
      {
        sweep: "scheduled",
        id: "inv-due-2",
        error: "Resend not configured",
      },
    ]);
  });

  test("runRecurringInvoicesSweep passes raw TipTap objects and marks generated only after delivery succeeds", async () => {
    const callOrder: string[] = [];
    const fromDoc = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Sender Inc" }] },
      ],
    };
    const paymentDoc = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "IBAN 123" }] },
      ],
    };

    const fakeDb = {
      transaction: mock(async (fn: (tx: Database) => Promise<unknown>) =>
        fn({} as Database),
      ),
    } as unknown as Database;

    const draftInvoiceFn = mock(async () => {
      callOrder.push("draft");
      return { id: "new-inv" };
    });
    const updateInvoiceFn = mock(async () => {
      callOrder.push("update");
      return { id: "new-inv" };
    });
    const deliverInvoice = mock(async () => {
      callOrder.push("deliver");
      return {
        invoiceId: "new-inv",
        filename: "INV-0010.pdf",
        fullPath: "team-1/invoices/INV-0010.pdf",
        fileSize: 256,
        emailSent: true,
      };
    });
    const markInvoiceGeneratedFn = mock(async () => {
      callOrder.push("markGenerated");
      return { status: "active" };
    });
    const recordInvoiceGenerationFailureFn = mock(async () => ({
      autoPaused: false,
    }));
    const notifyCreate = mock(async () => ({
      type: "invoice_created",
      activities: 1,
      emails: { sent: 0, skipped: 0, failed: 0 },
    }));

    const result = await runRecurringInvoicesSweep(fakeDb, {
      getDueInvoiceRecurringFn: mock(async () => ({
        data: [
          {
            id: "rec-1",
            teamId: "team-1",
            userId: "user-1",
            customerId: "cust-1",
            customerName: "Acme Corp",
            invoicesGenerated: 0,
            nextScheduledAt: "2026-06-01T00:00:00.000Z",
            timezone: "UTC",
            dueDateOffset: 30,
            amount: 500,
            currency: "USD",
            template: { currency: "USD" },
            templateId: null,
            paymentDetails: paymentDoc,
            fromDetails: fromDoc,
            noteDetails: null,
            topBlock: null,
            bottomBlock: null,
            vat: null,
            tax: null,
            discount: null,
            subtotal: 500,
            lineItems: [{ name: "Retainer", quantity: 1, price: 500 }],
          },
        ],
        hasMore: false,
      })) as unknown as NonNullable<
        InvoiceSweepDeps["getDueInvoiceRecurringFn"]
      >,
      checkInvoiceExistsFn: mock(async () => null) as unknown as NonNullable<
        InvoiceSweepDeps["checkInvoiceExistsFn"]
      >,
      getCustomerByIdFn: mock(async () => ({
        id: "cust-1",
        name: "Acme Corp",
        email: "billing@acme.test",
        billingEmail: null,
      })) as unknown as NonNullable<InvoiceSweepDeps["getCustomerByIdFn"]>,
      getNextInvoiceNumberFn: mock(
        async () => "INV-0010",
      ) as unknown as NonNullable<InvoiceSweepDeps["getNextInvoiceNumberFn"]>,
      draftInvoiceFn: draftInvoiceFn as unknown as NonNullable<
        InvoiceSweepDeps["draftInvoiceFn"]
      >,
      updateInvoiceFn: updateInvoiceFn as unknown as NonNullable<
        InvoiceSweepDeps["updateInvoiceFn"]
      >,
      deliverInvoice,
      markInvoiceGeneratedFn: markInvoiceGeneratedFn as unknown as NonNullable<
        InvoiceSweepDeps["markInvoiceGeneratedFn"]
      >,
      recordInvoiceGenerationFailureFn:
        recordInvoiceGenerationFailureFn as unknown as NonNullable<
          InvoiceSweepDeps["recordInvoiceGenerationFailureFn"]
        >,
      createNotifications: () =>
        ({
          create: notifyCreate,
        }) as unknown as ReturnType<
          NonNullable<InvoiceSweepDeps["createNotifications"]>
        >,
    });

    expect(result.counts).toEqual({ processed: 1, skipped: 0, failed: 0 });
    expect(result.errors).toEqual([]);
    expect(callOrder).toEqual(["draft", "update", "deliver", "markGenerated"]);
    expect(recordInvoiceGenerationFailureFn).not.toHaveBeenCalled();

    const draftArgs = (
      draftInvoiceFn.mock.calls as unknown as Array<
        [unknown, Record<string, unknown>]
      >
    )[0]?.[1];
    expect(draftArgs?.fromDetails).toEqual(fromDoc);
    expect(draftArgs?.paymentDetails).toEqual(paymentDoc);
    expect(typeof draftArgs?.customerDetails).toBe("object");
    expect(draftArgs?.customerDetails).toMatchObject({ type: "doc" });
  });

  test("runRecurringInvoicesSweep cleans up draft and records failure without marking generated when delivery fails", async () => {
    const fakeDb = {
      transaction: mock(async (fn: (tx: Database) => Promise<unknown>) =>
        fn({} as Database),
      ),
    } as unknown as Database;

    const draftInvoiceFn = mock(async () => ({ id: "new-inv" }));
    const updateInvoiceFn = mock(async () => ({ id: "new-inv" }));
    const deleteInvoiceFn = mock(async () => ({ id: "new-inv" }));
    const markInvoiceGeneratedFn = mock(async () => ({
      status: "active",
    }));
    const recordInvoiceGenerationFailureFn = mock(async () => ({
      autoPaused: false,
    }));
    const deliverInvoice = mock(async () => {
      throw new Error("Resend outage");
    });

    const result = await runRecurringInvoicesSweep(fakeDb, {
      getDueInvoiceRecurringFn: mock(async () => ({
        data: [
          {
            id: "rec-fail-1",
            teamId: "team-1",
            userId: "user-1",
            customerId: "cust-1",
            customerName: "Acme Corp",
            invoicesGenerated: 1,
            nextScheduledAt: "2026-06-01T00:00:00.000Z",
            timezone: "UTC",
            dueDateOffset: 30,
            amount: 500,
            currency: "USD",
            template: { currency: "USD" },
            templateId: null,
            paymentDetails: null,
            fromDetails: null,
            noteDetails: null,
            topBlock: null,
            bottomBlock: null,
            vat: null,
            tax: null,
            discount: null,
            subtotal: 500,
            lineItems: [{ name: "Retainer", quantity: 1, price: 500 }],
          },
        ],
        hasMore: false,
      })) as unknown as NonNullable<
        InvoiceSweepDeps["getDueInvoiceRecurringFn"]
      >,
      checkInvoiceExistsFn: mock(async () => null) as unknown as NonNullable<
        InvoiceSweepDeps["checkInvoiceExistsFn"]
      >,
      getCustomerByIdFn: mock(async () => ({
        id: "cust-1",
        name: "Acme Corp",
        email: "billing@acme.test",
        billingEmail: null,
      })) as unknown as NonNullable<InvoiceSweepDeps["getCustomerByIdFn"]>,
      getNextInvoiceNumberFn: mock(
        async () => "INV-0011",
      ) as unknown as NonNullable<InvoiceSweepDeps["getNextInvoiceNumberFn"]>,
      draftInvoiceFn: draftInvoiceFn as unknown as NonNullable<
        InvoiceSweepDeps["draftInvoiceFn"]
      >,
      updateInvoiceFn: updateInvoiceFn as unknown as NonNullable<
        InvoiceSweepDeps["updateInvoiceFn"]
      >,
      deleteInvoiceFn: deleteInvoiceFn as unknown as NonNullable<
        InvoiceSweepDeps["deleteInvoiceFn"]
      >,
      deliverInvoice,
      markInvoiceGeneratedFn: markInvoiceGeneratedFn as unknown as NonNullable<
        InvoiceSweepDeps["markInvoiceGeneratedFn"]
      >,
      recordInvoiceGenerationFailureFn:
        recordInvoiceGenerationFailureFn as unknown as NonNullable<
          InvoiceSweepDeps["recordInvoiceGenerationFailureFn"]
        >,
      createNotifications: () =>
        ({
          create: mock(async () => ({})),
        }) as unknown as ReturnType<
          NonNullable<InvoiceSweepDeps["createNotifications"]>
        >,
    });

    expect(result.counts).toEqual({ processed: 0, skipped: 0, failed: 1 });
    expect(result.errors).toEqual([
      {
        sweep: "recurring",
        id: "rec-fail-1",
        error: "Resend outage",
      },
    ]);
    expect(markInvoiceGeneratedFn).not.toHaveBeenCalled();
    expect(deleteInvoiceFn).toHaveBeenCalledTimes(1);
    expect(recordInvoiceGenerationFailureFn).toHaveBeenCalledTimes(1);
    expect(recordInvoiceGenerationFailureFn).toHaveBeenCalledWith(fakeDb, {
      id: "rec-fail-1",
      teamId: "team-1",
    });
  });

  test("runRecurringInvoicesSweep does not mark generated when retrying an existing draft fails delivery", async () => {
    const fakeDb = {} as Database;
    const markInvoiceGeneratedFn = mock(async () => ({
      status: "active",
    }));
    const recordInvoiceGenerationFailureFn = mock(async () => ({
      autoPaused: false,
    }));
    const deliverInvoice = mock(async () => {
      throw new Error("SMTP timeout");
    });

    const result = await runRecurringInvoicesSweep(fakeDb, {
      getDueInvoiceRecurringFn: mock(async () => ({
        data: [
          {
            id: "rec-retry-1",
            teamId: "team-1",
            userId: "user-1",
            customerId: "cust-1",
            customerName: "Acme Corp",
            invoicesGenerated: 2,
            nextScheduledAt: "2026-06-01T00:00:00.000Z",
            timezone: "UTC",
            dueDateOffset: 30,
            amount: 500,
            currency: "USD",
            template: { currency: "USD" },
            templateId: null,
            paymentDetails: null,
            fromDetails: null,
            noteDetails: null,
            topBlock: null,
            bottomBlock: null,
            vat: null,
            tax: null,
            discount: null,
            subtotal: 500,
            lineItems: [],
          },
        ],
        hasMore: false,
      })) as unknown as NonNullable<
        InvoiceSweepDeps["getDueInvoiceRecurringFn"]
      >,
      checkInvoiceExistsFn: mock(async () => ({
        id: "existing-draft-1",
        status: "draft",
        invoiceNumber: "INV-0012",
      })) as unknown as NonNullable<InvoiceSweepDeps["checkInvoiceExistsFn"]>,
      deliverInvoice,
      markInvoiceGeneratedFn: markInvoiceGeneratedFn as unknown as NonNullable<
        InvoiceSweepDeps["markInvoiceGeneratedFn"]
      >,
      recordInvoiceGenerationFailureFn:
        recordInvoiceGenerationFailureFn as unknown as NonNullable<
          InvoiceSweepDeps["recordInvoiceGenerationFailureFn"]
        >,
      createNotifications: () =>
        ({
          create: mock(async () => ({})),
        }) as unknown as ReturnType<
          NonNullable<InvoiceSweepDeps["createNotifications"]>
        >,
    });

    expect(result.counts).toEqual({ processed: 0, skipped: 0, failed: 1 });
    expect(markInvoiceGeneratedFn).not.toHaveBeenCalled();
    expect(recordInvoiceGenerationFailureFn).toHaveBeenCalledWith(fakeDb, {
      id: "rec-retry-1",
      teamId: "team-1",
    });
  });

  test("runOverdueInvoicesSweep marks past-due unpaid invoices overdue and skips future invoices", async () => {
    const findMany = mock(async () => [
      {
        id: "inv-past",
        teamId: "team-1",
        invoiceNumber: "INV-001",
        customerName: "Acme Corp",
        dueDate: "2026-01-10T00:00:00.000Z",
        template: { timezone: "UTC" },
      },
      {
        id: "inv-future",
        teamId: "team-1",
        invoiceNumber: "INV-002",
        customerName: "Beta LLC",
        dueDate: "2026-02-20T00:00:00.000Z",
        template: { timezone: "UTC" },
      },
    ]);

    const fakeDb = {
      query: {
        invoices: { findMany },
      },
    } as unknown as Database;

    const updateInvoiceFn = mock(async () => ({ id: "inv-past" })) as any;
    const notifyCreate = mock(async () => ({
      type: "invoice_overdue",
      activities: 1,
      emails: { sent: 1, skipped: 0, failed: 0 },
    }));

    const result = await runOverdueInvoicesSweep(fakeDb, {
      updateInvoiceFn,
      createNotifications: () => ({ create: notifyCreate }) as any,
      now: () => new Date("2026-01-15T12:00:00.000Z"),
    });

    expect(result.counts).toEqual({ processed: 1, skipped: 1, failed: 0 });
    expect(result.errors).toEqual([]);
    expect(updateInvoiceFn).toHaveBeenCalledTimes(1);
    expect(updateInvoiceFn).toHaveBeenCalledWith(fakeDb, {
      id: "inv-past",
      teamId: "team-1",
      status: "overdue",
    });
    expect(notifyCreate).toHaveBeenCalledTimes(1);
    expect(notifyCreate).toHaveBeenCalledWith(
      "invoice_overdue",
      "team-1",
      {
        invoiceId: "inv-past",
        invoiceNumber: "INV-001",
        customerName: "Acme Corp",
        source: "system",
      },
      { sendEmail: true },
    );
  });
});
