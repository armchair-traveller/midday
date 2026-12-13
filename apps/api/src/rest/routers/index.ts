import { OpenAPIHono } from "@hono/zod-openapi";
import { protectedMiddleware } from "../middleware";
import { bankAccountsRouter } from "./bank-accounts";
import { chatRouter } from "./chat";
import { cronRouter } from "./cron";
import { customersRouter } from "./customers";
import { documentsRouter } from "./documents";
import { filesRouter } from "./files";
import { inboxRouter } from "./inbox";
import { invoicePaymentsRouter } from "./invoice-payments";
import { invoicesRouter } from "./invoices";
import { notificationsRouter } from "./notifications";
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

// Mount public or custom-auth routes first
routers.route("/cron", cronRouter);
routers.route("/webhook", webhookRouter);
routers.route("/files", filesRouter);
routers.route("/invoice-payments", invoicePaymentsRouter);

// Apply protected middleware to all subsequent routes
routers.use(...protectedMiddleware);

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
routers.route("/chat", chatRouter);

export { routers };
