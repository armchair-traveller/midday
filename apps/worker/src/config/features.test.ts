import { describe, expect, test } from "bun:test";
import { getEnabledProcessorNames } from "../processors/manifest";
import {
  getDynamicSchedulerTemplates,
  getStaticSchedulerConfigs,
} from "../schedulers";
import { getWorkerBindHost } from "../utils/env";
import { shouldSendExportNotification } from "../utils/export-options";
import {
  getDisabledJobFeature,
  getEnabledWorkerQueueNames,
  getImportFollowUpJobs,
  getWorkerFeatures,
  isWorkerJobEnabled,
} from "./features";

describe("worker local-runtime feature gates", () => {
  test("defaults every optional integration to disabled", () => {
    const features = getWorkerFeatures({});

    expect(features).toEqual({
      accounting: false,
      ai: false,
      autoMatch: false,
      banking: false,
      billing: false,
      bots: false,
      inboxProviders: false,
      insights: false,
      recurringInvoices: false,
      upcomingNotifications: false,
    });
    expect(getEnabledWorkerQueueNames(features)).toEqual([
      "inbox",
      "transactions",
      "documents",
      "invoices",
      "teams",
      "notifications",
    ]);
  });

  test("only exact lowercase true enables optional features", () => {
    const disabled = getWorkerFeatures({
      INSIGHTS_ENABLED: "TRUE",
      MATCH_AUTO_ENABLED: "1",
      MIDDAY_ACCOUNTING_ENABLED: "yes",
      MIDDAY_AI_ENABLED: "True",
      MIDDAY_BANKING_ENABLED: "TRUE",
      MIDDAY_BOTS_ENABLED: "1",
      MIDDAY_INBOX_PROVIDERS_ENABLED: "yes",
      MIDDAY_RECURRING_INVOICES_ENABLED: "on",
      MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED: "TRUE",
    });
    expect(Object.values(disabled).some(Boolean)).toBe(false);

    const enabled = getWorkerFeatures({
      INSIGHTS_ENABLED: "true",
      MATCH_AUTO_ENABLED: "true",
      MIDDAY_ACCOUNTING_ENABLED: "true",
      MIDDAY_AI_ENABLED: "true",
      MIDDAY_BANKING_ENABLED: "true",
      MIDDAY_BOTS_ENABLED: "true",
      MIDDAY_INBOX_PROVIDERS_ENABLED: "true",
      MIDDAY_RECURRING_INVOICES_ENABLED: "true",
      MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED: "true",
    });

    expect(enabled).toEqual({
      accounting: true,
      ai: true,
      autoMatch: true,
      banking: true,
      billing: false,
      bots: true,
      inboxProviders: true,
      insights: true,
      recurringInvoices: true,
      upcomingNotifications: true,
    });
  });

  test("insights require both the worker AI gate and INSIGHTS_ENABLED", () => {
    expect(getWorkerFeatures({ INSIGHTS_ENABLED: "true" }).insights).toBe(
      false,
    );
    expect(getWorkerFeatures({ MIDDAY_AI_ENABLED: "true" }).insights).toBe(
      false,
    );
    expect(
      getWorkerFeatures({
        INSIGHTS_ENABLED: "true",
        MIDDAY_AI_ENABLED: "true",
      }).insights,
    ).toBe(true);
  });

  test("keeps core processors while excluding provider and billing processors", () => {
    const features = getWorkerFeatures({});
    const processorNames = getEnabledProcessorNames(features);

    expect(processorNames).toContain("import-transactions");
    expect(processorNames).toContain("export-transactions");
    expect(processorNames).toContain("export-team-data");
    expect(processorNames).toContain("process-export");
    expect(processorNames).toContain("process-document");
    expect(processorNames).toContain("process-attachment");
    expect(processorNames).toContain("process-transaction-attachment");

    expect(processorNames).not.toContain("sync-institutions");
    expect(processorNames).not.toContain("sync-scheduler");
    expect(processorNames).not.toContain("enrich-transactions");
    expect(processorNames).not.toContain("export-to-accounting");
    expect(processorNames).not.toContain("activity-notification-flush");
    expect(processorNames).not.toContain("invoice-recurring-scheduler");
    expect(processorNames).not.toContain("invoice-upcoming-notification");
    expect(processorNames).not.toContain("payment-issue");
  });

  test("identifies disabled mixed-queue jobs for harmless runtime skips", () => {
    const features = getWorkerFeatures({});

    expect(getDisabledJobFeature("enrich-transactions", features)).toBe("ai");
    expect(getDisabledJobFeature("payment-issue", features)).toBe("billing");
    expect(getDisabledJobFeature("export-transactions", features)).toBeNull();
    expect(isWorkerJobEnabled("export-transactions", features)).toBe(true);
    expect(isWorkerJobEnabled("future-unclassified-job", features)).toBe(false);
  });

  test("does not create optional import follow-up jobs by default", () => {
    expect(getImportFollowUpJobs(getWorkerFeatures({}))).toEqual([]);
    expect(
      getImportFollowUpJobs(getWorkerFeatures({ MIDDAY_AI_ENABLED: "true" })),
    ).toEqual(["enrich-transactions"]);
    expect(
      getImportFollowUpJobs(getWorkerFeatures({ MATCH_AUTO_ENABLED: "true" })),
    ).toEqual(["match-transactions-bidirectional"]);
  });

  test("filters static and dynamic schedulers through the same gates", () => {
    const disabled = getWorkerFeatures({});
    expect(getStaticSchedulerConfigs(disabled)).toEqual([]);
    expect(getDynamicSchedulerTemplates(disabled)).toEqual([]);

    const enabled = getWorkerFeatures({
      INSIGHTS_ENABLED: "true",
      MATCH_AUTO_ENABLED: "true",
      MIDDAY_AI_ENABLED: "true",
      MIDDAY_BANKING_ENABLED: "true",
      MIDDAY_BOTS_ENABLED: "true",
      MIDDAY_INBOX_PROVIDERS_ENABLED: "true",
      MIDDAY_RECURRING_INVOICES_ENABLED: "true",
      MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED: "true",
    });
    expect(getStaticSchedulerConfigs(enabled).map(({ name }) => name)).toEqual([
      "no-match-scheduler",
      "sync-institutions",
      "invoice-recurring-scheduler",
      "invoice-upcoming-notification",
      "activity-notification-flush",
      "rates-scheduler",
      "insights-weekly-dispatcher",
    ]);
    expect(
      getDynamicSchedulerTemplates(enabled).map(({ template }) => template),
    ).toEqual(["inbox-sync-scheduler"]);
  });
});

describe("core local worker behavior", () => {
  test("binds to loopback outside production unless explicitly overridden", () => {
    expect(getWorkerBindHost({})).toBe("127.0.0.1");
    expect(getWorkerBindHost({ NODE_ENV: "production" })).toBe("0.0.0.0");
    expect(getWorkerBindHost({ MIDDAY_BIND_HOST: "::1" })).toBe("::1");
  });

  test("background export does not require a notification when sendEmail is false", () => {
    expect(
      shouldSendExportNotification({
        accountantEmail: "accountant@example.com",
        sendEmail: false,
      }),
    ).toBe(false);
    expect(
      shouldSendExportNotification({
        accountantEmail: "accountant@example.com",
        sendEmail: true,
      }),
    ).toBe(true);
  });
});
