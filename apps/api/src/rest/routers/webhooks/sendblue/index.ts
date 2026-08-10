import { registerMiddayBotRuntime } from "@api/bot/runtime";
import type { Context } from "@api/rest/types";
import { safeCompare } from "@api/utils/safe-compare";
import { OpenAPIHono } from "@hono/zod-openapi";
import { bot } from "@midday/bot";
import { HTTPException } from "hono/http-exception";

const app = new OpenAPIHono<Context>();

registerMiddayBotRuntime();

app.post("/", async (c) => {
  const expectedSecret = process.env.SENDBLUE_WEBHOOK_SECRET;
  const providedSecret = c.req.header("sb-signing-secret");

  if (
    !expectedSecret ||
    !providedSecret ||
    !safeCompare(providedSecret, expectedSecret)
  ) {
    throw new HTTPException(401, { message: "Invalid webhook signature" });
  }

  await bot.initialize();
  return bot.webhooks.sendblue(c.req.raw);
});

export const sendblueWebhookRouter = app;
