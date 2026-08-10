import { beforeEach, describe, expect, mock, test } from "bun:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import Stripe from "stripe";
import type { Context } from "../../rest/types";

type MockFn = ReturnType<typeof mock<(...args: any[]) => any>>;

const initializeMock = mock(() => Promise.resolve());
const sendblueWebhookMock = mock(() =>
  Promise.resolve(new Response("OK", { status: 200 })),
);
const telegramWebhookMock = mock(() =>
  Promise.resolve(new Response("OK", { status: 200 })),
);
const getInvoiceByIdMock = mock(() => Promise.resolve(null)) as MockFn;
const getInvoiceByPaymentIntentIdMock = mock(() =>
  Promise.resolve(null),
) as MockFn;
const getTeamByStripeAccountIdMock = mock(() =>
  Promise.resolve(null),
) as MockFn;
const updateInvoiceMock = mock(() => Promise.resolve(null)) as MockFn;
const updateTeamByIdMock = mock(() => Promise.resolve(null)) as MockFn;
const triggerJobMock = mock(() => Promise.resolve({ id: "job-1" })) as MockFn;

mock.module("@api/bot/runtime", () => ({
  registerMiddayBotRuntime: mock(() => undefined),
}));

mock.module("@midday/bot", () => ({
  bot: {
    initialize: initializeMock,
    webhooks: {
      sendblue: sendblueWebhookMock,
      telegram: telegramWebhookMock,
    },
  },
}));

mock.module("@midday/db/client", () => ({
  getPrimaryDb: (database: unknown) => database,
}));

mock.module("@midday/db/queries", () => ({
  getInvoiceById: getInvoiceByIdMock,
  getInvoiceByPaymentIntentId: getInvoiceByPaymentIntentIdMock,
  getTeamByStripeAccountId: getTeamByStripeAccountIdMock,
  updateInvoice: updateInvoiceMock,
  updateTeamById: updateTeamByIdMock,
}));

mock.module("@midday/job-client", () => ({
  triggerJob: triggerJobMock,
}));

mock.module("@midday/logger", () => ({
  logger: {
    debug: mock(() => undefined),
    error: mock(() => undefined),
    info: mock(() => undefined),
    warn: mock(() => undefined),
  },
}));

const { sendblueWebhookRouter } = await import(
  "../../rest/routers/webhooks/sendblue"
);
const { stripeWebhookRouter } = await import(
  "../../rest/routers/webhooks/stripe"
);
const { telegramWebhookRouter } = await import(
  "../../rest/routers/webhooks/telegram"
);

function createApp() {
  const app = new OpenAPIHono<Context>();
  app.route("/webhooks/sendblue", sendblueWebhookRouter);
  return app;
}

function createStripeApp() {
  const app = new OpenAPIHono<Context>();
  app.use(
    "*",
    createMiddleware<Context>(async (c, next) => {
      c.set("db", {} as Context["Variables"]["db"]);
      await next();
    }),
  );
  app.route("/webhooks/stripe", stripeWebhookRouter);
  return app;
}

function createTelegramApp() {
  const app = new OpenAPIHono<Context>();
  app.route("/webhooks/telegram", telegramWebhookRouter);
  return app;
}

const STRIPE_WEBHOOK_SECRET = "whsec_webhook-binding-test";

async function postStripeEvent(event: Record<string, unknown>) {
  const payload = JSON.stringify(event);
  const signature = await Stripe.webhooks.generateTestHeaderStringAsync({
    payload,
    secret: STRIPE_WEBHOOK_SECRET,
  });

  return createStripeApp().request("/webhooks/stripe", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": signature,
    },
    body: payload,
  });
}

function createStripeEvent(params: {
  type: "payment_intent.succeeded" | "charge.refunded";
  account?: string;
  object: Record<string, unknown>;
}) {
  return {
    id: "evt_webhook_binding",
    object: "event",
    account: params.account,
    api_version: "2026-06-30.basil",
    created: Math.floor(Date.now() / 1000),
    data: { object: params.object },
    livemode: false,
    pending_webhooks: 1,
    request: null,
    type: params.type,
  };
}

describe("REST: POST /webhooks/sendblue", () => {
  const app = createApp();

  beforeEach(() => {
    process.env.SENDBLUE_WEBHOOK_SECRET = "sendblue-test-secret";
    initializeMock.mockClear();
    sendblueWebhookMock.mockClear();
  });

  test("accepts the adapter's signing-secret header", async () => {
    const response = await app.request("/webhooks/sendblue", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sb-signing-secret": "sendblue-test-secret",
      },
      body: JSON.stringify({ message_handle: "message-1" }),
    });

    expect(response.status).toBe(200);
    expect(initializeMock).toHaveBeenCalledTimes(1);
    expect(sendblueWebhookMock).toHaveBeenCalledTimes(1);
  });

  test("rejects the old or missing header before initializing the bot", async () => {
    const response = await app.request("/webhooks/sendblue", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-webhook-secret": "sendblue-test-secret",
      },
      body: JSON.stringify({ message_handle: "message-1" }),
    });

    expect(response.status).toBe(401);
    expect(initializeMock).not.toHaveBeenCalled();
    expect(sendblueWebhookMock).not.toHaveBeenCalled();
  });
});

describe("REST: POST /webhooks/telegram", () => {
  beforeEach(() => {
    process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN = "telegram-test-secret";
    initializeMock.mockClear();
    telegramWebhookMock.mockClear();
  });

  test("accepts Telegram's configured secret-token header", async () => {
    const response = await createTelegramApp().request("/webhooks/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "telegram-test-secret",
      },
      body: JSON.stringify({ update_id: 1 }),
    });

    expect(response.status).toBe(200);
    expect(initializeMock).toHaveBeenCalledTimes(1);
    expect(telegramWebhookMock).toHaveBeenCalledTimes(1);
  });

  test("rejects a missing secret before initializing the bot", async () => {
    const response = await createTelegramApp().request("/webhooks/telegram", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ update_id: 1 }),
    });

    expect(response.status).toBe(401);
    expect(initializeMock).not.toHaveBeenCalled();
    expect(telegramWebhookMock).not.toHaveBeenCalled();
  });
});

describe("REST: POST /webhooks/stripe event bindings", () => {
  beforeEach(() => {
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = STRIPE_WEBHOOK_SECRET;
    process.env.STRIPE_SECRET_KEY = "sk_test_webhook-binding";

    getInvoiceByIdMock.mockReset();
    getInvoiceByIdMock.mockImplementation(() => Promise.resolve(null));
    getInvoiceByPaymentIntentIdMock.mockReset();
    getInvoiceByPaymentIntentIdMock.mockImplementation(() =>
      Promise.resolve(null),
    );
    getTeamByStripeAccountIdMock.mockReset();
    getTeamByStripeAccountIdMock.mockImplementation(() =>
      Promise.resolve(null),
    );
    updateInvoiceMock.mockReset();
    updateInvoiceMock.mockImplementation(() => Promise.resolve(null));
    updateTeamByIdMock.mockReset();
    updateTeamByIdMock.mockImplementation(() => Promise.resolve(null));
    triggerJobMock.mockReset();
    triggerJobMock.mockImplementation(() => Promise.resolve({ id: "job-1" }));
  });

  test("ignores a succeeded payment intent from another connected account", async () => {
    getTeamByStripeAccountIdMock.mockImplementationOnce(() =>
      Promise.resolve({ id: "team-other" }),
    );
    getInvoiceByIdMock.mockImplementationOnce(() =>
      Promise.resolve({
        id: "invoice-1",
        teamId: "team-1",
        paymentIntentId: "pi-1",
      }),
    );

    const response = await postStripeEvent(
      createStripeEvent({
        type: "payment_intent.succeeded",
        account: "acct-other",
        object: {
          id: "pi-1",
          amount: 1_000,
          metadata: { invoice_id: "invoice-1", team_id: "team-1" },
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(getTeamByStripeAccountIdMock).toHaveBeenCalledWith({}, "acct-other");
    expect(updateInvoiceMock).not.toHaveBeenCalled();
    expect(triggerJobMock).not.toHaveBeenCalled();
  });

  test("ignores a succeeded payment intent that is not stored on the invoice", async () => {
    getTeamByStripeAccountIdMock.mockImplementationOnce(() =>
      Promise.resolve({ id: "team-1" }),
    );
    getInvoiceByIdMock.mockImplementationOnce(() =>
      Promise.resolve({
        id: "invoice-1",
        teamId: "team-1",
        paymentIntentId: "pi-stored",
      }),
    );

    const response = await postStripeEvent(
      createStripeEvent({
        type: "payment_intent.succeeded",
        account: "acct-team-1",
        object: {
          id: "pi-attacker",
          amount: 1_000,
          metadata: { invoice_id: "invoice-1", team_id: "team-1" },
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(updateInvoiceMock).not.toHaveBeenCalled();
    expect(triggerJobMock).not.toHaveBeenCalled();
  });

  test("ignores a refund whose connected account does not own the invoice", async () => {
    getTeamByStripeAccountIdMock.mockImplementationOnce(() =>
      Promise.resolve({ id: "team-other" }),
    );
    getInvoiceByPaymentIntentIdMock.mockImplementationOnce(() =>
      Promise.resolve({
        id: "invoice-1",
        teamId: "team-1",
        paymentIntentId: "pi-1",
      }),
    );

    const response = await postStripeEvent(
      createStripeEvent({
        type: "charge.refunded",
        account: "acct-other",
        object: { id: "ch-1", payment_intent: "pi-1" },
      }),
    );

    expect(response.status).toBe(200);
    expect(updateInvoiceMock).not.toHaveBeenCalled();
    expect(triggerJobMock).not.toHaveBeenCalled();
  });
});
