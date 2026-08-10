import {
  createTRPCRouter,
  ownerProcedure,
  protectedProcedure,
} from "@api/trpc/init";
import { BILLING_DISABLED_MESSAGE } from "@api/utils/billing";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

const disabledInvoicePaymentsProcedure = ownerProcedure.use(() => {
  throw new TRPCError({
    code: "FORBIDDEN",
    message: BILLING_DISABLED_MESSAGE,
  });
});

export const invoicePaymentsRouter = createTRPCRouter({
  // Keep the read shape stable for dashboards created before billing was
  // disabled, but do not expose stale Stripe connection fields.
  stripeStatus: protectedProcedure.query(({ ctx: { teamId } }) => {
    if (!teamId) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Team not found",
      });
    }

    return {
      connected: false,
      status: null,
      stripeAccountId: null,
    };
  }),

  getConnectUrl: disabledInvoicePaymentsProcedure.query(() => null),

  disconnectStripe: disabledInvoicePaymentsProcedure.mutation(() => null),

  refundPayment: disabledInvoicePaymentsProcedure
    .input(z.object({ invoiceId: z.string().uuid() }))
    .mutation(() => null),
});
