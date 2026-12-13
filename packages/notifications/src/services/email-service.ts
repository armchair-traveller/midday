import type { Database } from "@midday/db/client";
import { shouldSendNotification } from "@midday/db/queries";
import InsightsWeeklyEmail from "@midday/email/emails/insights-weekly";
import InvoiceEmail from "@midday/email/emails/invoice";
import InvoiceOverdueEmail from "@midday/email/emails/invoice-overdue";
import InvoicePaidEmail from "@midday/email/emails/invoice-paid";
import InvoiceReminderEmail from "@midday/email/emails/invoice-reminder";
import TransactionsEmail from "@midday/email/emails/transactions";
import TransactionsExportedEmail from "@midday/email/emails/transactions-exported";
import UpcomingInvoicesEmail from "@midday/email/emails/upcoming-invoices";
import { render } from "@midday/email/render";
import { nanoid } from "nanoid";
import { type CreateEmailOptions, Resend } from "resend";
import type { EmailInput } from "../base";

export class EmailConfigError extends Error {
  readonly code = "EMAIL_NOT_CONFIGURED";

  constructor(message: string) {
    super(message);
    this.name = "EmailConfigError";
  }
}

export function getResendFromEmail(
  env: Record<string, string | undefined> = process.env,
): string {
  const from = env.RESEND_FROM_EMAIL?.trim();

  if (!from) {
    throw new EmailConfigError(
      "RESEND_FROM_EMAIL environment variable is required to send emails (e.g. invoices@yourdomain.com).",
    );
  }

  return from;
}

/**
 * Formats an RFC 5322 `From` header using `RESEND_FROM_EMAIL`.
 *
 * Accepts either a bare email address (`invoices@example.com`) or a named
 * address (`My Business <invoices@example.com>`). When `displayName` is
 * supplied, it replaces the display name while keeping the verified email.
 */
export function formatFromAddress(
  displayName?: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = getResendFromEmail(env);
  const angleMatch = /<([^<>]+)>/.exec(configured);
  const emailAddress = (angleMatch ? angleMatch[1] : configured)?.trim();

  if (!emailAddress?.includes("@")) {
    throw new EmailConfigError(
      "RESEND_FROM_EMAIL must contain a valid email address.",
    );
  }

  const sanitizedName = displayName?.replace(/[\r\n<>"]/g, "").trim();

  if (sanitizedName) {
    return `${sanitizedName} <${emailAddress}>`;
  }

  return configured;
}

export interface EmailServiceOptions {
  client?: Resend;
  env?: Record<string, string | undefined>;
}

export class EmailService {
  private client: Resend | null;
  private readonly env: Record<string, string | undefined>;

  constructor(
    private db: Database,
    options: EmailServiceOptions = {},
  ) {
    // Lazy initialization: never instantiate Resend at import/constructor time
    this.client = options.client ?? null;
    this.env = options.env ?? process.env;
  }

  #getClient(): Resend {
    if (this.client) {
      return this.client;
    }

    const apiKey = this.env.RESEND_API_KEY?.trim();
    if (!apiKey) {
      throw new EmailConfigError(
        "RESEND_API_KEY environment variable is required to send emails.",
      );
    }

    this.client = new Resend(apiKey);
    return this.client;
  }

  async sendBulk(emails: EmailInput[], notificationType: string) {
    if (emails.length === 0) {
      return {
        sent: 0,
        skipped: 0,
        failed: 0,
      };
    }

    const eligibleEmails = await this.#filterEligibleEmails(
      emails,
      notificationType,
    );

    if (eligibleEmails.length === 0) {
      return {
        sent: 0,
        skipped: emails.length,
        failed: 0,
      };
    }

    // Validate Resend API key & sender config upfront so missing env fails loudly
    const client = this.#getClient();
    const emailPayloads = await Promise.all(
      eligibleEmails.map((email) => this.#buildEmailPayload(email)),
    );

    try {
      // Check if any emails have attachments - batch send doesn't support attachments
      const hasAttachments = emailPayloads.some(
        (payload) => payload.attachments && payload.attachments.length > 0,
      );
      let sent = 0;
      let failed = 0;

      if (hasAttachments) {
        // Send emails individually when attachments are present
        for (const payload of emailPayloads) {
          try {
            const response = await client.emails.send(payload);
            if (response.error) {
              console.error("Failed to send email:", response.error);
              failed++;
            } else {
              sent++;
            }
          } catch (error) {
            console.error("Failed to send email:", error);
            failed++;
          }
        }
      } else {
        // Use batch send when no attachments
        const response = await client.batch.send(emailPayloads);

        if (response.error) {
          console.error("Failed to send emails:", response.error);
          failed = eligibleEmails.length;
        } else {
          sent = eligibleEmails.length;
        }
      }

      return {
        sent,
        skipped: emails.length - eligibleEmails.length,
        failed,
      };
    } catch (error) {
      if (error instanceof EmailConfigError) {
        throw error;
      }

      console.error("Failed to send emails:", error);
      return {
        sent: 0,
        skipped: emails.length - eligibleEmails.length,
        failed: eligibleEmails.length,
      };
    }
  }

  async #filterEligibleEmails(emails: EmailInput[], notificationType: string) {
    const eligibleEmails = await Promise.all(
      emails.map(async (email) => {
        // For customer emails (with explicit 'to' field), always send - decision made at notification level
        if (email.to && email.to.length > 0) {
          return email;
        }

        // For team emails (no 'to' field), check user's notification settings
        const shouldSend = await shouldSendNotification(
          this.db,
          email.user.id,
          email.user.team_id,
          notificationType,
          "email",
        );

        return shouldSend ? email : null;
      }),
    );

    return eligibleEmails.filter(Boolean) as EmailInput[];
  }

  async #buildEmailPayload(email: EmailInput): Promise<CreateEmailOptions> {
    let html: string;
    if (email.template) {
      const template = this.#getTemplate(email.template as string);
      html = await render(template(email.data as any));
    } else {
      throw new Error(`No template found for email: ${email.template}`);
    }

    if (!email.subject) {
      throw new Error(`No subject found for email: ${email.template}`);
    }

    // Use explicit 'to' field if provided, otherwise default to user email
    const recipients = email.to || [email.user.email];

    const payload: CreateEmailOptions = {
      from: email.from || formatFromAddress(undefined, this.env),
      to: recipients,
      subject: email.subject,
      html,
      headers: {
        "X-Entity-Ref-ID": nanoid(),
        ...email.headers,
      },
    };

    // Add optional fields if present
    if (email.replyTo) payload.replyTo = email.replyTo;
    if (email.cc) payload.cc = email.cc;
    if (email.bcc) payload.bcc = email.bcc;
    if (email.attachments) payload.attachments = email.attachments;
    if (email.tags) payload.tags = email.tags;
    if (email.text) payload.text = email.text;

    return payload;
  }

  #getTemplate(templateName: string) {
    const templates = {
      "invoice-overdue": InvoiceOverdueEmail,
      "invoice-paid": InvoicePaidEmail,
      invoice: InvoiceEmail,
      "invoice-reminder": InvoiceReminderEmail,
      transactions: TransactionsEmail,
      "transactions-exported": TransactionsExportedEmail,
      "upcoming-invoices": UpcomingInvoicesEmail,
      "insights-weekly": InsightsWeeklyEmail,
    };

    const template = templates[templateName as keyof typeof templates];

    if (!template) {
      throw new Error(`Unknown email template: ${templateName}`);
    }

    return template;
  }
}
