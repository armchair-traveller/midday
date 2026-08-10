import { publicMiddleware, withRuntimeFeature } from "@api/rest/middleware";
import type { Context } from "@api/rest/types";
import { isRuntimeFeatureEnabled } from "@api/utils/runtime-features";
import { OpenAPIHono } from "@hono/zod-openapi";

const app = new OpenAPIHono<Context>();

// Apply public middleware to all webhooks (no authentication required)
app.use("*", ...publicMiddleware);
app.use("/inbox/*", withRuntimeFeature("inboxProviders"));
app.use("/plaid/*", withRuntimeFeature("banking"));
app.use("/sendblue/*", withRuntimeFeature("bots"));
app.use("/teller/*", withRuntimeFeature("banking"));
app.use("/telegram/*", withRuntimeFeature("bots"));
app.use("/whatsapp/*", withRuntimeFeature("bots"));

if (isRuntimeFeatureEnabled("inboxProviders")) {
  const { inboxWebhookRouter } = await import("./inbox");
  app.route("/inbox", inboxWebhookRouter);
}

if (isRuntimeFeatureEnabled("banking")) {
  const [{ plaidWebhookRouter }, { tellerWebhookRouter }] = await Promise.all([
    import("./plaid"),
    import("./teller"),
  ]);
  app.route("/plaid", plaidWebhookRouter);
  app.route("/teller", tellerWebhookRouter);
}

if (isRuntimeFeatureEnabled("bots")) {
  const [
    { sendblueWebhookRouter },
    { telegramWebhookRouter },
    { whatsappWebhookRouter },
  ] = await Promise.all([
    import("./sendblue"),
    import("./telegram"),
    import("./whatsapp"),
  ]);
  app.route("/sendblue", sendblueWebhookRouter);
  app.route("/telegram", telegramWebhookRouter);
  app.route("/whatsapp", whatsappWebhookRouter);
}

export { app as webhookRouter };
