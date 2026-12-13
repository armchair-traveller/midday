import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { Database } from "@midday/db/client";
import { Hono } from "hono";
import { createCronRouter } from "../rest/routers/cron";
import {
  type InvoiceCronSummary,
  runOverdueInvoicesSweep,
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
  ) {
    const app = new Hono();
    app.route("/cron", createCronRouter({ runSweeps }));
    return { app, runSweeps };
  }

  test("returns 500 fail-closed when CRON_SECRET is unset", async () => {
    const { app, runSweeps } = createTestCronApp();

    const res = await app.request("/cron/invoices", {
      headers: { Authorization: "Bearer anything" },
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "CRON_SECRET is not configured",
    });
    expect(runSweeps).not.toHaveBeenCalled();
  });

  test("returns 401 when Authorization header is missing", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";
    const { app, runSweeps } = createTestCronApp();

    const res = await app.request("/cron/invoices");

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(runSweeps).not.toHaveBeenCalled();
  });

  test("returns 401 when Bearer token does not match CRON_SECRET", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";
    const { app, runSweeps } = createTestCronApp();

    const res = await app.request("/cron/invoices", {
      headers: { Authorization: "Bearer wrong-token" },
    });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(runSweeps).not.toHaveBeenCalled();
  });

  test("returns 200 and runs sweeps on valid CRON_SECRET", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";
    const { app, runSweeps } = createTestCronApp();

    const res = await app.request("/cron/invoices", {
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });

    expect(res.status).toBe(200);
    expect(runSweeps).toHaveBeenCalledTimes(1);
    expect(await res.json()).toEqual({
      scheduled: { processed: 1, skipped: 0, failed: 0 },
      recurring: { processed: 0, skipped: 0, failed: 0 },
      upcoming: { processed: 0, skipped: 0, failed: 0 },
      overdue: { processed: 2, skipped: 1, failed: 0 },
      errors: [],
    });
  });
});

describe("Invoice Cron Sweeps", () => {
  test("runScheduledInvoicesSweep claims due scheduled invoices and delivers each", async () => {
    const execute = mock(async () => ({
      rows: [{ id: "inv-due-1" }, { id: "inv-due-2" }],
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

    const result = await runScheduledInvoicesSweep(fakeDb, { deliverInvoice });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(deliverInvoice).toHaveBeenCalledTimes(2);
    expect(deliverInvoice).toHaveBeenCalledWith(fakeDb, {
      invoiceId: "inv-due-1",
      deliveryType: "create_and_send",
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
