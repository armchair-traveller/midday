import { publicMiddleware } from "@api/rest/middleware";
import type { Context } from "@api/rest/types";
import {
  type InvoiceCronSummary,
  runInvoiceCronSweeps,
} from "@api/services/invoices";
import { safeCompare } from "@api/utils/safe-compare";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Database } from "@midday/db/client";
import { createLoggerWithContext } from "@midday/logger";

const logger = createLoggerWithContext("rest:cron");

export interface CreateCronRouterOptions {
  runSweeps?: (db: Database) => Promise<InvoiceCronSummary>;
  getCronSecret?: () => string | undefined;
}

export function createCronRouter(options: CreateCronRouterOptions = {}) {
  const app = new OpenAPIHono<Context>();
  const runSweeps = options.runSweeps ?? runInvoiceCronSweeps;
  const getCronSecret =
    options.getCronSecret ?? (() => process.env.CRON_SECRET?.trim());

  app.use("*", ...publicMiddleware);

  app.get("/invoices", async (c) => {
    const cronSecret = getCronSecret();

    // FAIL-CLOSED: refuse to execute if CRON_SECRET is not configured
    if (!cronSecret) {
      logger.error("CRON_SECRET is not configured");
      return c.json({ error: "CRON_SECRET is not configured" }, 500);
    }

    const authHeader = c.req.header("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    const providedToken = authHeader.slice("Bearer ".length);
    if (!providedToken || !safeCompare(providedToken, cronSecret)) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    const db = c.get("db");
    const summary = await runSweeps(db);

    return c.json(summary, 200);
  });

  return app;
}

export const cronRouter = createCronRouter();
