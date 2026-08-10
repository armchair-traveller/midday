import { registerMiddayBotRuntime } from "@api/bot/runtime";
import type { Context } from "@api/rest/types";
import { safeCompare } from "@api/utils/safe-compare";
import { OpenAPIHono } from "@hono/zod-openapi";
import { bot } from "@midday/bot";
import { HTTPException } from "hono/http-exception";

const app = new OpenAPIHono<Context>();

registerMiddayBotRuntime();

app.post("/", async (c) => {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN;
  const providedSecret = c.req.header("x-telegram-bot-api-secret-token");

  if (
    !expectedSecret ||
    !providedSecret ||
    !safeCompare(providedSecret, expectedSecret)
  ) {
    throw new HTTPException(401, { message: "Invalid webhook signature" });
  }

  await bot.initialize();
  return bot.webhooks.telegram(c.req.raw);
});

export const telegramWebhookRouter = app;
