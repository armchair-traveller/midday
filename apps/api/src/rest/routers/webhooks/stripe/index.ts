import type { Context } from "@api/rest/types";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  getInvoiceById,
  getInvoiceByPaymentIntentId,
  getTeamByStripeAccountId,
  updateInvoice,
  updateTeamById,
} from "@midday/db/queries";
import { logger } from "@midday/logger";
import { Notifications } from "@midday/notifications";
import { HTTPException } from "hono/http-exception";
import Stripe from "stripe";

const app = new OpenAPIHono<Context>();

function getStripeClient(): Stripe {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new HTTPException(500, {
      message: "STRIPE_SECRET_KEY is not configured",
    });
  }
  return new Stripe(secretKey);
}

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
    const db = c.get("db");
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

    const stripe = getStripeClient();
    let event: Stripe.Event;

    try {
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

    const notifications = new Notifications(db);

    try {
      switch (event.type) {
        case "payment_intent.succeeded": {
          const paymentIntent = event.data.object;
          const invoiceId = paymentIntent.metadata?.invoice_id;
          const teamId = paymentIntent.metadata?.team_id;

          if (!invoiceId || !teamId) {
            logger.warn("Payment intent missing invoice metadata", {
              paymentIntentId: paymentIntent.id,
            });
            break;
          }

          const paidAt = new Date().toISOString();

          const updatedInvoice = await updateInvoice(db, {
            id: invoiceId,
            teamId,
            status: "paid",
            paidAt,
            paymentIntentId: paymentIntent.id,
          });

          if (updatedInvoice) {
            logger.info("Invoice marked as paid", {
              invoiceId,
              paymentIntentId: paymentIntent.id,
              amount: paymentIntent.amount,
            });

            const invoice = await getInvoiceById(db, { id: invoiceId });

            if (invoice) {
              await notifications.create(
                "invoice_paid",
                teamId,
                {
                  invoiceId,
                  invoiceNumber: invoice.invoiceNumber || "",
                  customerName: invoice.customerName || undefined,
                  paidAt,
                  source: "system",
                },
                { sendEmail: true },
              );

              logger.info("Invoice paid notification sent", {
                invoiceId,
                invoiceNumber: invoice.invoiceNumber,
              });
            }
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
          const paymentIntent = event.data.object;
          const invoiceId = paymentIntent.metadata?.invoice_id;

          logger.info("Payment failed for invoice", {
            invoiceId,
            paymentIntentId: paymentIntent.id,
            error: paymentIntent.last_payment_error?.message,
          });

          break;
        }

        case "charge.refunded": {
          const charge = event.data.object;
          const paymentIntentId =
            typeof charge.payment_intent === "string"
              ? charge.payment_intent
              : charge.payment_intent?.id;

          if (!paymentIntentId) {
            logger.warn("Refunded charge missing payment_intent", {
              chargeId: charge.id,
            });
            break;
          }

          const invoice = await getInvoiceByPaymentIntentId(
            db,
            paymentIntentId,
          );

          if (!invoice) {
            logger.warn("No invoice found for refunded payment intent", {
              paymentIntentId,
              chargeId: charge.id,
            });
            break;
          }

          const refundedAt = new Date().toISOString();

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

            await notifications.create(
              "invoice_refunded",
              invoice.teamId,
              {
                invoiceId: invoice.id,
                invoiceNumber: invoice.invoiceNumber || "",
                customerName: invoice.customerName || undefined,
                refundedAt,
              },
              { sendEmail: false },
            );

            logger.info("Invoice refund notification created", {
              invoiceId: invoice.id,
              invoiceNumber: invoice.invoiceNumber,
            });
          }

          break;
        }

        case "account.updated": {
          const account = event.data.object;

          logger.info("Connected account updated", {
            accountId: account.id,
            chargesEnabled: account.charges_enabled,
            payoutsEnabled: account.payouts_enabled,
          });

          const team = await getTeamByStripeAccountId(db, account.id);

          if (team) {
            let newStatus: string;
            if (account.charges_enabled && account.payouts_enabled) {
              newStatus = "connected";
            } else if (account.charges_enabled) {
              newStatus = "restricted";
            } else {
              newStatus = "disabled";
            }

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
    }

    return c.json({ received: true });
  },
);

export { app as stripeWebhookRouter };
