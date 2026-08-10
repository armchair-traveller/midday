import { isBankingEnabled } from "@midday/banking/config";

export type WorkerRuntimeEnv = {
  INSIGHTS_ENABLED?: string;
  MATCH_AUTO_ENABLED?: string;
  MIDDAY_ACCOUNTING_ENABLED?: string;
  MIDDAY_AI_ENABLED?: string;
  MIDDAY_BANKING_ENABLED?: string;
  MIDDAY_BOTS_ENABLED?: string;
  MIDDAY_INBOX_PROVIDERS_ENABLED?: string;
  MIDDAY_RECURRING_INVOICES_ENABLED?: string;
  MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED?: string;
};

export type WorkerFeatures = {
  accounting: boolean;
  ai: boolean;
  autoMatch: boolean;
  banking: boolean;
  billing: false;
  bots: boolean;
  inboxProviders: boolean;
  insights: boolean;
  recurringInvoices: boolean;
  upcomingNotifications: boolean;
};

export type WorkerFeature = keyof WorkerFeatures;

export type WorkerQueueName =
  | "accounting"
  | "customers"
  | "documents"
  | "inbox"
  | "inbox-provider"
  | "insights"
  | "institutions"
  | "invoices"
  | "notifications"
  | "rates"
  | "teams"
  | "transactions";

export type WorkerJobName =
  | "activity-notification-flush"
  | "batch-process-matching"
  | "cancellation-email-followup"
  | "cancellation-email-immediate"
  | "classify-document"
  | "classify-image"
  | "delete-team"
  | "dispatch-insights"
  | "embed-document-tags"
  | "enrich-customer"
  | "enrich-transactions"
  | "export-team-data"
  | "export-to-accounting"
  | "export-transactions"
  | "generate-invoice"
  | "generate-team-insights"
  | "import-transactions"
  | "initial-setup"
  | "invoice-recurring-scheduler"
  | "invoice-upcoming-notification"
  | "match-transactions-bidirectional"
  | "no-match-scheduler"
  | "notification"
  | "payment-issue"
  | "process-attachment"
  | "process-document"
  | "process-export"
  | "process-transaction-attachment"
  | "rates-scheduler"
  | "schedule-invoice"
  | "send-invoice-email"
  | "send-invoice-reminder"
  | "slack-upload"
  | "sync-accounting-attachments"
  | "sync-institutions"
  | "sync-scheduler"
  | "update-account-base-currency"
  | "update-base-currency";

const WORKER_QUEUE_NAMES: WorkerQueueName[] = [
  "inbox",
  "inbox-provider",
  "transactions",
  "documents",
  "rates",
  "institutions",
  "accounting",
  "invoices",
  "customers",
  "teams",
  "insights",
  "notifications",
];

const QUEUE_REQUIREMENTS: Partial<
  Record<WorkerQueueName, readonly WorkerFeature[]>
> = {
  accounting: ["accounting"],
  customers: ["ai"],
  "inbox-provider": ["inboxProviders"],
  insights: ["insights"],
  institutions: ["banking"],
  rates: ["banking"],
};

const JOB_REQUIREMENTS: Record<WorkerJobName, readonly WorkerFeature[]> = {
  "activity-notification-flush": ["bots"],
  "batch-process-matching": ["autoMatch"],
  "cancellation-email-followup": ["billing"],
  "cancellation-email-immediate": ["billing"],
  "classify-document": ["ai"],
  "classify-image": ["ai"],
  "delete-team": [],
  "dispatch-insights": ["insights"],
  "embed-document-tags": ["ai"],
  "enrich-customer": ["ai"],
  "enrich-transactions": ["ai"],
  "export-team-data": [],
  "export-to-accounting": ["accounting"],
  "export-transactions": [],
  "generate-invoice": [],
  "generate-team-insights": ["insights"],
  "import-transactions": [],
  "initial-setup": ["inboxProviders"],
  "invoice-recurring-scheduler": ["recurringInvoices"],
  "invoice-upcoming-notification": ["upcomingNotifications"],
  "match-transactions-bidirectional": ["autoMatch"],
  "no-match-scheduler": ["autoMatch"],
  notification: [],
  "payment-issue": ["billing"],
  "process-attachment": [],
  "process-document": [],
  "process-export": [],
  "process-transaction-attachment": [],
  "rates-scheduler": ["banking"],
  "schedule-invoice": [],
  "send-invoice-email": [],
  "send-invoice-reminder": [],
  "slack-upload": ["bots", "ai"],
  "sync-accounting-attachments": ["accounting"],
  "sync-institutions": ["banking"],
  "sync-scheduler": ["inboxProviders"],
  "update-account-base-currency": [],
  "update-base-currency": [],
};

function isExactlyTrue(value: string | undefined): boolean {
  return value === "true";
}

/**
 * Optional worker integrations are fail-safe: only an exact, lowercase
 * string "true" enables them. Subscription billing remains unsupported in
 * this fork and therefore has no enable flag.
 */
export function getWorkerFeatures(
  runtimeEnv: WorkerRuntimeEnv = process.env as WorkerRuntimeEnv,
): WorkerFeatures {
  const ai = isExactlyTrue(runtimeEnv.MIDDAY_AI_ENABLED);

  return {
    accounting: isExactlyTrue(runtimeEnv.MIDDAY_ACCOUNTING_ENABLED),
    ai,
    autoMatch: isExactlyTrue(runtimeEnv.MATCH_AUTO_ENABLED),
    banking: isBankingEnabled(runtimeEnv),
    billing: false,
    bots: isExactlyTrue(runtimeEnv.MIDDAY_BOTS_ENABLED),
    inboxProviders: isExactlyTrue(runtimeEnv.MIDDAY_INBOX_PROVIDERS_ENABLED),
    insights: ai && isExactlyTrue(runtimeEnv.INSIGHTS_ENABLED),
    recurringInvoices: isExactlyTrue(
      runtimeEnv.MIDDAY_RECURRING_INVOICES_ENABLED,
    ),
    upcomingNotifications: isExactlyTrue(
      runtimeEnv.MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED,
    ),
  };
}

export function isWorkerFeatureEnabled(
  feature: WorkerFeature,
  features: WorkerFeatures = getWorkerFeatures(),
): boolean {
  return features[feature];
}

function getDisabledRequirement(
  requirements: readonly WorkerFeature[] | undefined,
  features: WorkerFeatures,
): WorkerFeature | null {
  return requirements?.find((feature) => !features[feature]) ?? null;
}

export function isWorkerQueueEnabled(
  queueName: WorkerQueueName,
  features: WorkerFeatures = getWorkerFeatures(),
): boolean {
  return (
    getDisabledRequirement(QUEUE_REQUIREMENTS[queueName], features) === null
  );
}

export function getEnabledWorkerQueueNames(
  features: WorkerFeatures = getWorkerFeatures(),
): WorkerQueueName[] {
  return WORKER_QUEUE_NAMES.filter((queueName) =>
    isWorkerQueueEnabled(queueName, features),
  );
}

export function getDisabledJobFeature(
  jobName: string,
  features: WorkerFeatures = getWorkerFeatures(),
): WorkerFeature | null {
  return getDisabledRequirement(
    JOB_REQUIREMENTS[jobName as WorkerJobName],
    features,
  );
}

export function isWorkerJobEnabled(
  jobName: string,
  features: WorkerFeatures = getWorkerFeatures(),
): boolean {
  return (
    Object.hasOwn(JOB_REQUIREMENTS, jobName) &&
    getDisabledJobFeature(jobName, features) === null
  );
}

export function getImportFollowUpJobs(
  features: WorkerFeatures = getWorkerFeatures(),
): Array<"enrich-transactions" | "match-transactions-bidirectional"> {
  const jobs: Array<
    "enrich-transactions" | "match-transactions-bidirectional"
  > = [];

  if (features.ai) {
    jobs.push("enrich-transactions");
  }
  if (features.autoMatch) {
    jobs.push("match-transactions-bidirectional");
  }

  return jobs;
}
