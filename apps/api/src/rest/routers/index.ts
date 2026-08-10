import { isRuntimeFeatureEnabled } from "@api/utils/runtime-features";
import { OpenAPIHono } from "@hono/zod-openapi";
import { protectedMiddleware, withRuntimeFeature } from "../middleware";
import { appsRouter } from "./apps";
import { bankAccountsRouter } from "./bank-accounts";
import { customersRouter } from "./customers";
import { desktopRouter } from "./desktop";
import { documentsRouter } from "./documents";
import { filesRouter } from "./files";
import { inboxRouter } from "./inbox";

import { invoicesRouter } from "./invoices";
import { mcpRouter } from "./mcp";
import { notificationsRouter } from "./notifications";
import oauthRouter from "./oauth";
import { reportsRouter } from "./reports";
import { searchRouter } from "./search";
import { tagsRouter } from "./tags";
import { teamsRouter } from "./teams";
import { trackerEntriesRouter } from "./tracker-entries";
import { trackerProjectsRouter } from "./tracker-projects";
import { transactionsRouter } from "./transactions";

import { usersRouter } from "./users";
import { webhookRouter } from "./webhooks";

const routers = new OpenAPIHono();

// Mount public routes first (these handle their own auth or are fully public)
routers.route("/oauth", oauthRouter);
routers.route("/webhook", webhookRouter);
routers.route("/files", filesRouter);
routers.route("/apps", appsRouter);
routers.route("/desktop", desktopRouter);
routers.route("/mcp", mcpRouter);
routers.use("/connectors/catalog/*", withRuntimeFeature("ai"));

if (isRuntimeFeatureEnabled("ai")) {
  const { connectorsCatalogRouter } = await import("./connectors-catalog");
  routers.route("/connectors/catalog", connectorsCatalogRouter);
}

// Apply protected middleware to all subsequent routes
routers.use(...protectedMiddleware);
routers.use("/chat/*", withRuntimeFeature("ai"));

// Mount protected routes
routers.route("/notifications", notificationsRouter);
routers.route("/transactions", transactionsRouter);
routers.route("/teams", teamsRouter);
routers.route("/users", usersRouter);
routers.route("/customers", customersRouter);
routers.route("/bank-accounts", bankAccountsRouter);
routers.route("/tags", tagsRouter);
routers.route("/documents", documentsRouter);
routers.route("/inbox", inboxRouter);

routers.route("/invoices", invoicesRouter);
routers.route("/search", searchRouter);
routers.route("/reports", reportsRouter);
routers.route("/tracker-projects", trackerProjectsRouter);
routers.route("/tracker-entries", trackerEntriesRouter);

if (isRuntimeFeatureEnabled("ai")) {
  const { chatRouter } = await import("./chat");
  routers.route("/chat", chatRouter);
}

export { routers };
