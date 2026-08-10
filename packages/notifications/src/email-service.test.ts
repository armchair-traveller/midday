import { describe, expect, test } from "bun:test";
import type { Database } from "@midday/db/client";
import { Notifications } from "./index";
import { EmailService } from "./services/email-service";

describe("optional email delivery", () => {
  test("constructs notification services without a Resend credential", async () => {
    const originalApiKey = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;

    try {
      expect(() => new Notifications({} as Database)).not.toThrow();

      const emailService = new EmailService({} as Database);
      expect(await emailService.sendBulk([], "document_uploaded")).toEqual({
        sent: 0,
        skipped: 0,
        failed: 0,
      });
    } finally {
      if (originalApiKey === undefined) {
        delete process.env.RESEND_API_KEY;
      } else {
        process.env.RESEND_API_KEY = originalApiKey;
      }
    }
  });

  test("returns a failed result for an eligible email without a Resend credential", async () => {
    const originalApiKey = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;

    try {
      const emailService = new EmailService({} as Database);

      expect(
        await emailService.sendBulk(
          [
            {
              user: {
                id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
                email: "owner@example.com",
                team_id: "7ba7b810-9dad-11d1-80b4-00c04fd430c8",
              },
              to: ["customer@example.com"],
              template: "invoice-reminder",
              subject: "Payment reminder",
              data: {
                companyName: "Acme Inc.",
                teamName: "Example Team",
                invoiceNumber: "INV-001",
                link: "https://example.com/invoice",
              },
            },
          ],
          "invoice_reminder_sent",
        ),
      ).toEqual({ sent: 0, skipped: 0, failed: 1 });
    } finally {
      if (originalApiKey === undefined) {
        delete process.env.RESEND_API_KEY;
      } else {
        process.env.RESEND_API_KEY = originalApiKey;
      }
    }
  });
});
