import { describe, expect, it, mock } from "bun:test";
import type { Database } from "@midday/db/client";
import type { Resend } from "resend";
import type { EmailInput } from "../base";
import {
  EmailConfigError,
  EmailService,
  formatFromAddress,
  getResendFromEmail,
} from "./email-service";

const mockDb = {} as Database;

const baseCustomerEmail: EmailInput = {
  template: "invoice",
  to: ["customer@example.com"],
  subject: "Invoice INV-001",
  user: {
    id: "user-1",
    email: "owner@example.com",
    team_id: "team-1",
  },
  data: {
    customerName: "Acme Corp",
    teamName: "Solo Studio",
    link: "https://finance.example.com/i/token-123",
  },
};

describe("formatFromAddress & getResendFromEmail", () => {
  it("throws EmailConfigError when RESEND_FROM_EMAIL is missing or invalid", () => {
    expect(() => getResendFromEmail({})).toThrow(EmailConfigError);
    expect(() => getResendFromEmail({ RESEND_FROM_EMAIL: "   " })).toThrow(
      "RESEND_FROM_EMAIL",
    );
    expect(() =>
      formatFromAddress("Solo Studio", { RESEND_FROM_EMAIL: "not-an-email" }),
    ).toThrow(EmailConfigError);
  });

  it("formats bare email with optional display name", () => {
    const env = { RESEND_FROM_EMAIL: "invoices@solostudio.com" };
    expect(formatFromAddress(undefined, env)).toBe("invoices@solostudio.com");
    expect(formatFromAddress("Solo Studio", env)).toBe(
      "Solo Studio <invoices@solostudio.com>",
    );
  });

  it("handles named RESEND_FROM_EMAIL and overrides display name cleanly", () => {
    const env = {
      RESEND_FROM_EMAIL: "Default Billing <billing@solostudio.com>",
    };
    expect(formatFromAddress(undefined, env)).toBe(
      "Default Billing <billing@solostudio.com>",
    );
    expect(formatFromAddress("Custom Sender", env)).toBe(
      "Custom Sender <billing@solostudio.com>",
    );
  });

  it("strips header injection characters from displayName", () => {
    const env = { RESEND_FROM_EMAIL: "invoices@solostudio.com" };
    expect(formatFromAddress('Acme\r\n<evil>"', env)).toBe(
      "Acmeevil <invoices@solostudio.com>",
    );
  });
});

describe("EmailService", () => {
  it("lazily initializes without throwing when RESEND_API_KEY and RESEND_FROM_EMAIL are unset", async () => {
    const service = new EmailService(mockDb, { env: {} });
    // Sending an empty list does not require Resend configuration
    expect(await service.sendBulk([], "invoice_sent")).toEqual({
      sent: 0,
      skipped: 0,
      failed: 0,
    });
  });

  it("throws an actionable EmailConfigError when RESEND_API_KEY is missing on send", async () => {
    const service = new EmailService(mockDb, {
      env: { RESEND_FROM_EMAIL: "invoices@solostudio.com" },
    });

    await expect(
      service.sendBulk([baseCustomerEmail], "invoice_sent"),
    ).rejects.toThrow("RESEND_API_KEY");
  });

  it("throws an actionable EmailConfigError when RESEND_FROM_EMAIL is missing on send", async () => {
    const fakeClient = {
      batch: { send: mock(async () => ({ data: [], error: null })) },
      emails: { send: mock(async () => ({ data: { id: "1" }, error: null })) },
    } as unknown as Resend;

    const service = new EmailService(mockDb, {
      client: fakeClient,
      env: { RESEND_API_KEY: "re_test_123" },
    });

    await expect(
      service.sendBulk([baseCustomerEmail], "invoice_sent"),
    ).rejects.toThrow("RESEND_FROM_EMAIL");
  });

  it("uses batch.send when no attachments are present", async () => {
    const batchSend = mock(async (_payloads: unknown[]) => ({
      data: [{ id: "email-1" }],
      error: null,
    }));
    const singleSend = mock(async (_payload: unknown) => ({
      data: { id: "email-single" },
      error: null,
    }));

    const fakeClient = {
      batch: { send: batchSend },
      emails: { send: singleSend },
    } as unknown as Resend;

    const service = new EmailService(mockDb, {
      client: fakeClient,
      env: {
        RESEND_API_KEY: "re_test_123",
        RESEND_FROM_EMAIL: "invoices@solostudio.com",
      },
    });

    const result = await service.sendBulk([baseCustomerEmail], "invoice_sent");
    expect(result).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(batchSend).toHaveBeenCalledTimes(1);
    expect(singleSend).toHaveBeenCalledTimes(0);

    const firstBatch = batchSend.mock.calls[0]?.[0] as
      | Array<{ from: string; to: string[]; subject: string; html: string }>
      | undefined;
    const sentPayload = firstBatch?.[0];
    if (!sentPayload) {
      throw new Error("Expected batch.send to receive an email payload");
    }
    expect(sentPayload.from).toBe("invoices@solostudio.com");
    expect(sentPayload.to).toEqual(["customer@example.com"]);
    expect(sentPayload.subject).toBe("Invoice INV-001");
    expect(typeof sentPayload.html).toBe("string");
  });

  it("uses emails.send individually when PDF attachments are present", async () => {
    const batchSend = mock(async () => ({ data: [], error: null }));
    const singleSend = mock(async (_payload: unknown) => ({
      data: { id: "email-with-pdf" },
      error: null,
    }));

    const fakeClient = {
      batch: { send: batchSend },
      emails: { send: singleSend },
    } as unknown as Resend;

    const service = new EmailService(mockDb, {
      client: fakeClient,
      env: {
        RESEND_API_KEY: "re_test_123",
        RESEND_FROM_EMAIL: "invoices@solostudio.com",
      },
    });

    const emailWithPdf: EmailInput = {
      ...baseCustomerEmail,
      from: "Solo Studio <invoices@solostudio.com>",
      attachments: [
        {
          filename: "INV-001.pdf",
          content: Buffer.from("%PDF-1.4").toString("base64"),
        },
      ],
    };

    const result = await service.sendBulk([emailWithPdf], "invoice_sent");
    expect(result).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(batchSend).toHaveBeenCalledTimes(0);
    expect(singleSend).toHaveBeenCalledTimes(1);

    const sentPayload = singleSend.mock.calls[0]?.[0] as any;
    expect(sentPayload.from).toBe("Solo Studio <invoices@solostudio.com>");
    expect(sentPayload.attachments).toHaveLength(1);
    expect(sentPayload.attachments[0].filename).toBe("INV-001.pdf");
  });
});
