import { afterEach, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { apiDependencies } from "@midday/health/probes";
import { createCallerFactory } from "../../trpc/init";
import { billingRouter } from "../../trpc/routers/billing";
import { BILLING_DISABLED_MESSAGE } from "../../utils/billing";
import { createTestContext } from "../helpers/test-context";
import { mocks } from "../setup";

const createCaller = createCallerFactory(billingRouter);
const originalBillingFlag = process.env.MIDDAY_BILLING_ENABLED;

afterEach(() => {
  if (originalBillingFlag === undefined) {
    delete process.env.MIDDAY_BILLING_ENABLED;
  } else {
    process.env.MIDDAY_BILLING_ENABLED = originalBillingFlag;
  }
});

describe("billing safeguards", () => {
  test("blocks every billing procedure even when an operator sets a billing flag", async () => {
    process.env.MIDDAY_BILLING_ENABLED = "true";
    mocks.polarSubscriptionsList.mockClear();
    mocks.polarSubscriptionsUpdate.mockClear();

    const caller = createCaller(createTestContext());
    const billingCalls: Array<() => Promise<unknown>> = [
      () =>
        caller.createCheckout({
          plan: "starter",
          embedOrigin: "http://localhost:3001",
        }),
      () => caller.orders({ pageSize: 25 }),
      () => caller.getInvoice("order-id"),
      () => caller.checkInvoiceStatus("order-id"),
      () => caller.getActiveSubscription(),
      () => caller.getPortalUrl(),
      () => caller.cancelSubscription({ reason: "other" }),
      () => caller.reactivateSubscription(),
    ];

    for (const callBillingProcedure of billingCalls) {
      await expect(callBillingProcedure()).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: BILLING_DISABLED_MESSAGE,
      });
    }

    expect(mocks.polarSubscriptionsList).not.toHaveBeenCalled();
    expect(mocks.polarSubscriptionsUpdate).not.toHaveBeenCalled();
  });

  test("does not mount the Polar webhook or readiness probe", async () => {
    const webhookIndex = await Bun.file(
      resolve(import.meta.dir, "../../rest/routers/webhooks/index.ts"),
    ).text();

    expect(webhookIndex).not.toContain("polarWebhookRouter");
    expect(webhookIndex).not.toContain('app.route("/polar"');
    expect(webhookIndex).not.toContain("stripeWebhookRouter");
    expect(webhookIndex).not.toContain('app.route("/stripe"');
    expect(
      apiDependencies().map((dependency) => dependency.name),
    ).not.toContain("polar");
  });
});
