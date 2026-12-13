import { trpcServer } from "@hono/trpc-server";
import { OpenAPIHono } from "@hono/zod-openapi";
import { getAIConfig, isAIConfigured } from "@midday/ai";
import { getPoolStats } from "@midday/db/client";
import { checkHealth } from "@midday/db/utils/health";
import { createLoggerWithContext, logger } from "@midday/logger";
import { getApiUrl, getAppUrl } from "@midday/utils/envs";
import { Scalar } from "@scalar/hono-api-reference";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { routers } from "./rest/routers";
import type { Context } from "./rest/types";
import { createTRPCContext } from "./trpc/init";
import { appRouter } from "./trpc/routers/_app";
import { httpLogger } from "./utils/logger";
import { getRequestTrace } from "./utils/request-trace";

export interface CreateApiAppOptions {
  basePath?: string;
}

function normalizeBasePath(basePath?: string): string {
  if (!basePath) return "";
  const trimmed = basePath.replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}` : "";
}

export function createApiApp(options: CreateApiAppOptions = {}) {
  const normalizedBasePath = normalizeBasePath(options.basePath);
  const rootApp = new OpenAPIHono<Context>();
  const app = normalizedBasePath
    ? rootApp.basePath(normalizedBasePath)
    : rootApp;

  app.use(httpLogger());
  app.use(
    secureHeaders({
      crossOriginResourcePolicy: "cross-origin",
    }),
  );

  // Fail-closed CORS: only allow explicitly configured origins (NEVER '*')
  app.use(
    "*",
    cors({
      origin: process.env.ALLOWED_API_ORIGINS
        ? process.env.ALLOWED_API_ORIGINS.split(",")
            .map((origin) => origin.trim())
            .filter(Boolean)
        : [],
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
      allowHeaders: [
        "Authorization",
        "Content-Type",
        "User-Agent",
        "accept-language",
        "cf-ray",
        "trpc-accept",
        "x-request-id",
        "x-trpc-source",
        "x-user-locale",
        "x-user-timezone",
        "x-user-country",
        "x-force-primary",
      ],
      exposeHeaders: [
        "Content-Length",
        "Content-Type",
        "Cache-Control",
        "Cross-Origin-Resource-Policy",
        "Server-Timing",
      ],
      maxAge: 86400,
    }),
  );

  const debugPerf = process.env.DEBUG_PERF === "true";
  const perfLoggerHono = debugPerf
    ? createLoggerWithContext("perf:trpc")
    : null;
  const trpcEndpoint = `${normalizedBasePath}/trpc`;

  app.use("/trpc/*", async (c, next) => {
    const start = performance.now();
    await next();
    const elapsed = performance.now() - start;
    const procedures = c.req.path
      .replace(`${trpcEndpoint}/`, "")
      .replace(/^\/trpc\//, "")
      .split(",");

    c.header(
      "Server-Timing",
      `total;dur=${elapsed.toFixed(1)},procedures;desc="${procedures.join(",")}"`,
    );

    if (perfLoggerHono) {
      const { requestId, cfRay } = getRequestTrace(c.req);
      perfLoggerHono.info("request", {
        totalMs: +elapsed.toFixed(2),
        procedureCount: procedures.length,
        procedures,
        status: c.res.status,
        pool: getPoolStats(),
        requestId,
        cfRay,
      });
    }
  });

  app.use(
    "/trpc/*",
    trpcServer({
      endpoint: trpcEndpoint,
      router: appRouter,
      createContext: createTRPCContext,
      onError: ({ error, path }) => {
        logger.error(`[tRPC] ${path}`, {
          message: error.message,
          code: error.code,
          cause: error.cause instanceof Error ? error.cause.message : undefined,
          stack: error.stack,
        });
      },
    }),
  );

  app.get("/favicon.ico", (c) => c.body(null, 204));
  app.get("/robots.txt", (c) => c.body(null, 204));

  app.get("/health", async (c) => {
    const start = performance.now();
    let dbStatus: "ok" | "error" = "ok";

    try {
      await checkHealth();
    } catch (error) {
      dbStatus = "error";
      logger.error("Health check database ping failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const aiConfigured = isAIConfigured();
    const aiProvider = getAIConfig()?.provider ?? null;

    c.header(
      "Server-Timing",
      `app;dur=${(performance.now() - start).toFixed(2)}`,
    );
    c.header("X-Server-Timestamp", Date.now().toString());

    const status = dbStatus === "ok" ? "ok" : "degraded";
    return c.json(
      {
        status,
        db: dbStatus,
        ai: {
          configured: aiConfigured,
          provider: aiProvider,
        },
      },
      dbStatus === "ok" ? 200 : 503,
    );
  });

  app.get("/openapi", (c) => {
    const appUrl = getAppUrl();
    const apiUrl = getApiUrl();

    const openAPIConfig = {
      openapi: "3.1.0",
      info: {
        version: "1.0.0",
        title: "Midday API",
        description:
          "Personal financial workspace API for Invoicing, Time tracking, Vault storage & Financial Overview.",
        contact: {
          name: "Midday",
          url: appUrl,
        },
        license: {
          name: "AGPL-3.0 license",
          url: "https://github.com/midday-ai/midday/blob/main/LICENSE",
        },
      },
      servers: [
        {
          url: apiUrl,
          description: "API Server",
        },
      ],
      security: [{ token: [] }] as Record<string, string[]>[],
      tags: [
        { name: "Bank Accounts", description: "Manage bank accounts" },
        { name: "Customers", description: "Manage customers" },
        { name: "Documents", description: "Manage documents" },
        { name: "Files", description: "File operations" },
        { name: "Inbox", description: "Manage inbox items" },
        { name: "Invoice Payments", description: "Invoice payment processing" },
        { name: "Invoices", description: "Manage invoices" },
        { name: "Notifications", description: "Manage notifications" },
        { name: "Reports", description: "Financial reports" },
        { name: "Search", description: "Search endpoints" },
        { name: "Tags", description: "Manage tags" },
        { name: "Teams", description: "Manage teams" },
        { name: "Tracker Entries", description: "Manage time tracker entries" },
        { name: "Tracker Projects", description: "Manage tracker projects" },
        { name: "Tracker Timer", description: "Timer operations" },
        { name: "Transactions", description: "Manage transactions" },
        { name: "Users", description: "Manage users" },
        { name: "Webhooks", description: "Webhook endpoints" },
      ],
    };

    const spec = app.getOpenAPI31Document(openAPIConfig);

    const defaultErrorResponse = {
      description: "An error occurred",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ErrorResponse",
          },
        },
      },
    };

    for (const methods of Object.values(spec.paths ?? {})) {
      for (const [method, operation] of Object.entries(methods as object)) {
        if (
          method === "parameters" ||
          typeof operation !== "object" ||
          !operation
        ) {
          continue;
        }
        const op = operation as { responses?: Record<string, unknown> };
        if (!op.responses) continue;
        const hasError = Object.keys(op.responses).some(
          (code) => code >= "400" || code === "default",
        );
        if (!hasError) {
          op.responses.default = defaultErrorResponse;
        }
      }
    }

    if (!spec.components) spec.components = {};
    if (!spec.components.schemas) spec.components.schemas = {};
    (spec.components.schemas as Record<string, unknown>).ErrorResponse = {
      type: "object",
      properties: {
        error: {
          type: "string",
          description: "Error message",
          example: "Internal Server Error",
        },
        code: {
          type: "integer",
          description: "HTTP status code",
          example: 500,
        },
      },
      required: ["error"],
    };

    return c.json(spec);
  });

  app.openAPIRegistry.registerComponent("securitySchemes", "token", {
    type: "http",
    scheme: "bearer",
    description: "Bearer token (Supabase JWT or API key)",
  });

  app.get(
    "/",
    Scalar({
      url: `${normalizedBasePath}/openapi`,
      pageTitle: "Midday API",
      theme: "saturn",
    }),
  );

  app.route("/", routers);

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return err.getResponse();
    }

    logger.error(`[Hono] ${c.req.method} ${c.req.path}`, {
      message: err.message,
      stack: err.stack,
    });
    return c.json({ error: "Internal Server Error" }, 500);
  });

  return app;
}
