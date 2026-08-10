import type { Context } from "@api/rest/types";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { getPrimaryDb } from "@midday/db/client";
import {
  getInvoiceById,
  getInvoiceByPaymentIntentId,
  getTeamByStripeAccountId,
  updateInvoice,
  updateTeamById,
} from "@midday/db/queries";
import { triggerJob } from "@midday/job-client";
import { logger } from "@midday/logger";
import { HTTPException } from "hono/http-exception";
import Stripe from "stripe";

const app = new OpenAPIHono<Context>();

const webhookResponseSchema = z.object({
  received: z.boolean(),
});

app.openapi(
  createRoute({
    method: "post",
    path: "/",
    summary: "Stripe webhook handler",
    operationId: "stripeWebhook",
    description:
      "Handles Stripe webhook events for invoice payments. Verifies webhook signature and processes payment events.",
    tags: ["Webhooks"],
    responses: {
      200: {
        description: "Webhook processed successfully",
        content: {
          "application/json": {
            schema: webhookResponseSchema,
          },
        },
      },
      400: {
        description: "Invalid webhook signature or payload",
      },
    },
  }),
  async (c) => {
    const db = getPrimaryDb(c.get("db"));
    const signature = c.req.header("stripe-signature");

    if (!signature) {
      throw new HTTPException(400, {
        message: "Missing stripe-signature header",
      });
    }

    const webhookSecret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    if (!webhookSecret) {
      logger.error("STRIPE_CONNECT_WEBHOOK_SECRET not configured");
      throw new HTTPException(500, {
        message: "Webhook secret not configured",
      });
    }

    let event: Stripe.Event;

    try {
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
      const rawBody = await c.req.text();

      event = await stripe.webhooks.constructEventAsync(
        rawBody,
        signature,
        webhookSecret,
      );
    } catch (err) {
      logger.error("Stripe webhook signature verification failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      throw new HTTPException(400, { message: "Invalid webhook signature" });
    }

    logger.info("Stripe webhook received", {
      type: event.type,
      id: event.id,
    });

    try {
      switch (event.type) {
        case "payment_intent.succeeded": {
          const paymentIntent = event.data.object as Stripe.PaymentIntent;
          const invoiceId = paymentIntent.metadata?.invoice_id;
          const teamId = paymentIntent.metadata?.team_id;
          const stripeAccountId =
            typeof event.account === "string" ? event.account : null;

          if (!invoiceId || !teamId || !stripeAccountId) {
            logger.warn("Payment intent missing required webhook binding", {
              paymentIntentId: paymentIntent.id,
              hasInvoiceId: !!invoiceId,
              hasTeamId: !!teamId,
              hasStripeAccountId: !!stripeAccountId,
            });
            break;
          }

          const [team, invoice] = await Promise.all([
            getTeamByStripeAccountId(db, stripeAccountId),
            getInvoiceById(db, { id: invoiceId, teamId }),
          ]);

          if (
            !team ||
            team.id !== teamId ||
            !invoice ||
            invoice.paymentIntentId !== paymentIntent.id
          ) {
            logger.warn("Payment intent webhook binding mismatch", {
              paymentIntentId: paymentIntent.id,
              invoiceId,
              metadataTeamId: teamId,
              stripeAccountId,
              resolvedTeamId: team?.id,
              invoiceTeamId: invoice?.teamId,
              storedPaymentIntentId: invoice?.paymentIntentId,
            });
            break;
          }

          const paidAt = new Date().toISOString();

          // Update invoice to paid status
          const updatedInvoice = await updateInvoice(db, {
            id: invoice.id,
            teamId: team.id,
            status: "paid",
            paidAt,
          });

          if (updatedInvoice) {
            logger.info("Invoice marked as paid", {
              invoiceId,
              paymentIntentId: paymentIntent.id,
              amount: paymentIntent.amount,
            });

            // Trigger notification job from the already-bound invoice record.
            await triggerJob(
              "notification",
              {
                type: "invoice_paid",
                invoiceId: invoice.id,
                invoiceNumber: invoice.invoiceNumber || "",
                teamId: team.id,
                customerName: invoice.customerName || "",
                paidAt,
              },
              "notifications",
            );

            logger.info("Invoice paid notification triggered", {
              invoiceId: invoice.id,
              invoiceNumber: invoice.invoiceNumber,
            });
          } else {
            logger.warn(
              "Failed to update invoice - not found or unauthorized",
              {
                invoiceId,
                teamId,
              },
            );
          }

          break;
        }

        case "payment_intent.payment_failed": {
          const paymentIntent = event.data.object as Stripe.PaymentIntent;
          const invoiceId = paymentIntent.metadata?.invoice_id;

          logger.info("Payment failed for invoice", {
            invoiceId,
            paymentIntentId: paymentIntent.id,
            error: paymentIntent.last_payment_error?.message,
          });

          // Optionally: Send notification to team about failed payment
          // await tasks.trigger("notification", { ... });

          break;
        }

        case "charge.refunded": {
          const charge = event.data.object as Stripe.Charge;
          const paymentIntentId =
            typeof charge.payment_intent === "string"
              ? charge.payment_intent
              : charge.payment_intent?.id;
          const stripeAccountId =
            typeof event.account === "string" ? event.account : null;

          if (!paymentIntentId || !stripeAccountId) {
            logger.warn("Refunded charge missing required webhook binding", {
              chargeId: charge.id,
              hasPaymentIntentId: !!paymentIntentId,
              hasStripeAccountId: !!stripeAccountId,
            });
            break;
          }

          const [team, invoice] = await Promise.all([
            getTeamByStripeAccountId(db, stripeAccountId),
            getInvoiceByPaymentIntentId(db, paymentIntentId),
          ]);

          if (
            !team ||
            !invoice ||
            invoice.teamId !== team.id ||
            invoice.paymentIntentId !== paymentIntentId
          ) {
            logger.warn("Refund webhook binding mismatch", {
              paymentIntentId,
              chargeId: charge.id,
              stripeAccountId,
              resolvedTeamId: team?.id,
              invoiceTeamId: invoice?.teamId,
              storedPaymentIntentId: invoice?.paymentIntentId,
            });
            break;
          }

          const refundedAt = new Date().toISOString();

          // Update invoice: set status to refunded, keep payment history, set refundedAt
          const updatedInvoice = await updateInvoice(db, {
            id: invoice.id,
            teamId: invoice.teamId,
            status: "refunded",
            refundedAt,
          });

          if (updatedInvoice) {
            logger.info("Invoice marked as refunded", {
              invoiceId: invoice.id,
              invoiceNumber: invoice.invoiceNumber,
              paymentIntentId,
            });

            // Trigger refund notification job
            await triggerJob(
              "notification",
              {
                type: "invoice_refunded",
                invoiceId: invoice.id,
                invoiceNumber: invoice.invoiceNumber || "",
                teamId: invoice.teamId,
                customerName: invoice.customerName || "",
                refundedAt,
              },
              "notifications",
            );

            logger.info("Invoice refund notification triggered", {
              invoiceId: invoice.id,
              invoiceNumber: invoice.invoiceNumber,
            });
          }

          break;
        }

        case "account.updated": {
          // Handle connected account status changes
          const account = event.data.object as Stripe.Account;

          logger.info("Connected account updated", {
            accountId: account.id,
            chargesEnabled: account.charges_enabled,
            payoutsEnabled: account.payouts_enabled,
          });

          // Find the team associated with this Stripe account
          const team = await getTeamByStripeAccountId(db, account.id);

          if (team) {
            // Determine new status based on account capabilities
            let newStatus: string;
            if (account.charges_enabled && account.payouts_enabled) {
              newStatus = "connected";
            } else if (account.charges_enabled) {
              // Can accept charges but payouts restricted
              newStatus = "restricted";
            } else {
              // Cannot accept charges - payments will fail
              newStatus = "disabled";
            }

            // Only update if status changed
            if (team.stripeConnectStatus !== newStatus) {
              await updateTeamById(db, {
                id: team.id,
                data: {
                  stripeConnectStatus: newStatus,
                },
              });

              logger.info("Team Stripe status updated", {
                teamId: team.id,
                previousStatus: team.stripeConnectStatus,
                newStatus,
                accountId: account.id,
              });
            }
          } else {
            logger.warn("No team found for Stripe account", {
              accountId: account.id,
            });
          }

          break;
        }

        default:
          logger.debug("Unhandled Stripe webhook event type", {
            type: event.type,
          });
      }
    } catch (err) {
      logger.error("Error processing Stripe webhook", {
        error: err instanceof Error ? err.message : String(err),
        eventType: event.type,
        eventId: event.id,
      });
      // Don't throw - we want to return 200 to Stripe to prevent retries
      // for events we partially processed
    }

    return c.json({ received: true });
  },
);

export { app as stripeWebhookRouter };
