import { afterEach, describe, expect, test } from "bun:test";
import { withRuntimeFeature } from "@api/rest/middleware";
import {
  createCallerFactory,
  createTRPCRouter,
  featureProtectedProcedure,
} from "@api/trpc/init";
import { accountingRouter } from "@api/trpc/routers/accounting";
import { appsRouter } from "@api/trpc/routers/apps";
import { bankConnectionsRouter } from "@api/trpc/routers/bank-connections";
import { customersRouter } from "@api/trpc/routers/customers";
import { documentTagsRouter } from "@api/trpc/routers/document-tags";
import { documentsRouter } from "@api/trpc/routers/documents";
import { inboxRouter } from "@api/trpc/routers/inbox";
import { inboxAccountsRouter } from "@api/trpc/routers/inbox-accounts";
import { institutionsRouter } from "@api/trpc/routers/institutions";
import { invoiceRecurringRouter } from "@api/trpc/routers/invoice-recurring";
import { runtimeRouter } from "@api/trpc/routers/runtime";
import { searchRouter } from "@api/trpc/routers/search";
import { transactionAttachmentsRouter } from "@api/trpc/routers/transaction-attachments";
import {
  isRuntimeFeatureEnabled,
  type RuntimeFeature,
  runtimeFeatureDisabledMessage,
  runtimeFeatureEnvironment,
} from "@api/utils/runtime-features";
import { Hono } from "hono";
import { createTestContext } from "../helpers/test-context";
import { mocks } from "../setup";

const originalEnvironment = { ...process.env };

afterEach(() => {
  for (const environmentVariable of Object.values(runtimeFeatureEnvironment)) {
    const originalValue = originalEnvironment[environmentVariable];
    if (originalValue === undefined) {
      delete process.env[environmentVariable];
    } else {
      process.env[environmentVariable] = originalValue;
    }
  }
});

describe("runtime feature flags", () => {
  test("only accepts the exact literal true for every optional feature", () => {
    for (const feature of Object.keys(
      runtimeFeatureEnvironment,
    ) as RuntimeFeature[]) {
      const environmentVariable = runtimeFeatureEnvironment[feature];

      for (const value of [undefined, "", "false", "TRUE", "1", "yes"]) {
        const environment =
          value === undefined ? {} : { [environmentVariable]: value };
        expect(isRuntimeFeatureEnabled(feature, environment)).toBe(false);
      }

      expect(
        isRuntimeFeatureEnabled(feature, { [environmentVariable]: "true" }),
      ).toBe(true);
    }
  });

  test("publishes fail-closed runtime capabilities to the dashboard", async () => {
    for (const environmentVariable of Object.values(
      runtimeFeatureEnvironment,
    )) {
      process.env[environmentVariable] = "false";
    }

    const caller = createCallerFactory(runtimeRouter)(createTestContext());
    expect(await caller.capabilities()).toEqual({
      accounting: false,
      ai: false,
      banking: false,
      billing: false,
      bots: false,
      inboxProviders: false,
      recurringInvoices: false,
      upcomingNotifications: false,
    });

    process.env.MIDDAY_AI_ENABLED = "true";
    process.env.MIDDAY_BANKING_ENABLED = "true";
    expect(await caller.capabilities()).toMatchObject({
      ai: true,
      banking: true,
      billing: false,
    });
  });

  test("blocks a tRPC resolver before it can run when disabled", async () => {
    delete process.env.MIDDAY_AI_ENABLED;
    let resolverRan = false;
    const router = createTRPCRouter({
      guarded: featureProtectedProcedure("ai").query(() => {
        resolverRan = true;
        return "ok";
      }),
    });
    const caller = createCallerFactory(router)(createTestContext());

    await expect(caller.guarded()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: runtimeFeatureDisabledMessage("ai"),
    });
    expect(resolverRan).toBe(false);
  });

  test("allows a tRPC resolver only when explicitly enabled", async () => {
    process.env.MIDDAY_AI_ENABLED = "true";
    const router = createTRPCRouter({
      guarded: featureProtectedProcedure("ai").query(() => "ok"),
    });
    const caller = createCallerFactory(router)(createTestContext());

    expect(await caller.guarded()).toBe("ok");
  });

  test("binds every optional integration family to its feature gate", async () => {
    process.env.MIDDAY_ACCOUNTING_ENABLED = "false";
    process.env.MIDDAY_AI_ENABLED = "false";
    process.env.MIDDAY_BANKING_ENABLED = "false";
    process.env.MIDDAY_BOTS_ENABLED = "false";
    process.env.MIDDAY_INBOX_PROVIDERS_ENABLED = "false";
    process.env.MIDDAY_RECURRING_INVOICES_ENABLED = "false";

    const router = createTRPCRouter({
      accounting: accountingRouter,
      apps: appsRouter,
      bankConnections: bankConnectionsRouter,
      customers: customersRouter,
      inboxAccounts: inboxAccountsRouter,
      institutions: institutionsRouter,
      invoiceRecurring: invoiceRecurringRouter,
    });
    const caller = createCallerFactory(router)(createTestContext());
    const calls = [
      {
        call: () => caller.accounting.getConnections(),
        feature: "accounting" as const,
      },
      {
        call: () =>
          caller.customers.enrich({
            id: "b3b7c1e2-4c2a-4e7a-9c1a-2b7c1e24c2a4",
          }),
        feature: "ai" as const,
      },
      {
        call: () => caller.bankConnections.get(),
        feature: "banking" as const,
      },
      {
        call: () => caller.institutions.get({ countryCode: "US" }),
        feature: "banking" as const,
      },
      {
        call: () => caller.apps.createPlatformLinkToken({ provider: "slack" }),
        feature: "bots" as const,
      },
      {
        call: () => caller.inboxAccounts.get(),
        feature: "inboxProviders" as const,
      },
      {
        call: () =>
          caller.invoiceRecurring.resume({
            id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
          }),
        feature: "recurringInvoices" as const,
      },
    ];

    for (const { call, feature } of calls) {
      await expect(call()).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: runtimeFeatureDisabledMessage(feature),
      });
    }
  });

  test("blocks every recurring invoice endpoint before resolver work", async () => {
    process.env.MIDDAY_RECURRING_INVOICES_ENABLED = "false";
    const recurringId = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
    const caller = createCallerFactory(invoiceRecurringRouter)(
      createTestContext(),
    );
    const resolverMocks = [
      mocks.createInvoiceRecurring,
      mocks.updateInvoiceRecurring,
      mocks.getInvoiceRecurringById,
      mocks.getInvoiceRecurringList,
      mocks.deleteInvoiceRecurring,
      mocks.pauseInvoiceRecurring,
      mocks.resumeInvoiceRecurring,
      mocks.getUpcomingInvoices,
    ];

    for (const resolverMock of resolverMocks) {
      resolverMock.mockClear();
    }

    const calls: Array<() => Promise<unknown>> = [
      () =>
        caller.create({
          customerId: recurringId,
          frequency: "monthly_last_day",
          timezone: "UTC",
          endType: "never",
        }),
      () => caller.update({ id: recurringId, customerName: "Blocked" }),
      () => caller.get({ id: recurringId }),
      () => caller.list({}),
      () => caller.delete({ id: recurringId }),
      () => caller.pause({ id: recurringId }),
      () => caller.resume({ id: recurringId }),
      () => caller.getUpcoming({ id: recurringId, limit: 1 }),
    ];

    for (const call of calls) {
      await expect(call()).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: runtimeFeatureDisabledMessage("recurringInvoices"),
      });
    }

    for (const resolverMock of resolverMocks) {
      expect(resolverMock).not.toHaveBeenCalled();
    }
  });

  test("keeps document uploads usable with AI disabled", async () => {
    process.env.MIDDAY_AI_ENABLED = "false";
    mocks.triggerJob.mockReset();
    mocks.triggerJob.mockImplementation(() => ({ id: "job-123" }));
    mocks.updateDocuments.mockClear();
    const caller = createCallerFactory(documentsRouter)(createTestContext());

    const result = await caller.processDocument([
      {
        filePath: ["test-team-id", "vault", "archive.zip"],
        mimetype: "application/zip",
        size: 128,
      },
      {
        filePath: ["test-team-id", "vault", "invoice.pdf"],
        mimetype: "application/pdf",
        size: 128,
      },
    ]);

    expect(mocks.updateDocuments).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        ids: ["test-team-id/vault/archive.zip"],
        processingStatus: "completed",
      }),
    );
    expect(mocks.triggerJob).toHaveBeenCalledWith(
      "process-document",
      expect.objectContaining({
        filePath: ["test-team-id", "vault", "invoice.pdf"],
      }),
      "documents",
      expect.anything(),
    );
    expect(result).toEqual({ jobs: [{ id: "job-123" }] });
  });

  test("keeps attachment processing orchestration available with every optional feature disabled", async () => {
    for (const environmentVariable of Object.values(
      runtimeFeatureEnvironment,
    )) {
      process.env[environmentVariable] = "false";
    }

    mocks.triggerJob.mockReset();
    mocks.triggerJob.mockImplementation(() =>
      Promise.resolve({ id: "job-attachment-1" }),
    );
    mocks.getTransactionById.mockReset();
    mocks.getTransactionById.mockImplementation(() =>
      Promise.resolve({
        id: "f1e2d3c4-b5a6-7890-abcd-ef1234567890",
        teamId: "test-team-id",
      }),
    );

    const inbox = createCallerFactory(inboxRouter)(createTestContext());
    const inboxResult = await inbox.processAttachments([
      {
        filePath: ["test-team-id", "inbox", "receipt.pdf"],
        mimetype: "application/pdf",
        size: 128,
      },
    ]);

    expect(inboxResult).toEqual({ jobs: [{ id: "job-attachment-1" }] });
    expect(mocks.triggerJob).toHaveBeenCalledWith(
      "process-attachment",
      expect.objectContaining({
        filePath: ["test-team-id", "inbox", "receipt.pdf"],
        teamId: "test-team-id",
      }),
      "inbox",
    );

    mocks.triggerJob.mockClear();
    const transactionAttachments = createCallerFactory(
      transactionAttachmentsRouter,
    )(createTestContext());
    const transactionResult = await transactionAttachments.processAttachment([
      {
        filePath: [
          "test-team-id",
          "transactions",
          "f1e2d3c4-b5a6-7890-abcd-ef1234567890",
          "receipt.pdf",
        ],
        mimetype: "application/pdf",
        transactionId: "f1e2d3c4-b5a6-7890-abcd-ef1234567890",
      },
    ]);

    expect(transactionResult).toEqual({
      jobs: [{ id: "job-attachment-1" }],
    });
    expect(mocks.triggerJob).toHaveBeenCalledWith(
      "process-transaction-attachment",
      expect.objectContaining({
        filePath: [
          "test-team-id",
          "transactions",
          "f1e2d3c4-b5a6-7890-abcd-ef1234567890",
          "receipt.pdf",
        ],
        teamId: "test-team-id",
        transactionId: "f1e2d3c4-b5a6-7890-abcd-ef1234567890",
      }),
      "transactions",
    );

    mocks.triggerJob.mockReset();
    mocks.triggerJob.mockImplementation(() => ({ id: "job-123" }));
    mocks.getTransactionById.mockReset();
    mocks.getTransactionById.mockImplementation(() => null);
  });

  test("keeps tag creation and text search provider-free with AI disabled", async () => {
    process.env.MIDDAY_AI_ENABLED = "false";
    mocks.createDocumentTag.mockReset();
    mocks.createDocumentTag.mockImplementation(() =>
      Promise.resolve({
        id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
        name: "Important",
        slug: "important",
      }),
    );
    mocks.createDocumentTagEmbedding.mockClear();
    mocks.globalSearchQuery.mockReset();
    mocks.globalSearchQuery.mockImplementation(() => Promise.resolve([]));
    mocks.globalSemanticSearchQuery.mockClear();

    const documentTags = createCallerFactory(documentTagsRouter)(
      createTestContext(),
    );
    const search = createCallerFactory(searchRouter)(createTestContext());

    expect(await documentTags.create({ name: "Important" })).toMatchObject({
      slug: "important",
    });
    expect(mocks.createDocumentTagEmbedding).not.toHaveBeenCalled();

    expect(
      await search.global({
        searchTerm: "quarterly revenue",
        relevanceThreshold: 0.42,
      }),
    ).toEqual([]);
    expect(mocks.globalSearchQuery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ relevanceThreshold: 0.42 }),
    );
    expect(mocks.globalSemanticSearchQuery).not.toHaveBeenCalled();
  });

  test("returns service unavailable before an HTTP handler when disabled", async () => {
    process.env.MIDDAY_BOTS_ENABLED = "TRUE";
    let handlerRan = false;
    const app = new Hono();
    app.use("*", withRuntimeFeature("bots"));
    app.get("/", (context) => {
      handlerRan = true;
      return context.text("ok");
    });

    const response = await app.request("/");

    expect(response.status).toBe(503);
    expect(handlerRan).toBe(false);
  });

  test("gates a mounted provider router before its handler", async () => {
    process.env.MIDDAY_BOTS_ENABLED = "false";
    let providerHandlerRan = false;
    const app = new Hono();
    const providerRouter = new Hono();
    providerRouter.get("/install-url", (context) => {
      providerHandlerRan = true;
      return context.text("provider response");
    });
    app.use("/provider/*", withRuntimeFeature("bots"));
    app.route("/provider", providerRouter);

    const response = await app.request("/provider/install-url");

    expect(response.status).toBe(503);
    expect(providerHandlerRan).toBe(false);
  });
});
