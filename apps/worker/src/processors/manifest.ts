import type { Job } from "bullmq";
import {
  getWorkerFeatures,
  isWorkerJobEnabled,
  type WorkerFeatures,
  type WorkerJobName,
} from "../config/features";

export type WorkerProcessor = {
  handle: (job: Job) => Promise<unknown>;
};

type ProcessorLoader = () => Promise<WorkerProcessor>;

const processorLoaders: Record<WorkerJobName, ProcessorLoader> = {
  "activity-notification-flush": async () => {
    const { ActivityNotificationFlushProcessor } = await import(
      "./notifications/activity-notification-flush"
    );
    return new ActivityNotificationFlushProcessor();
  },
  "batch-process-matching": async () => {
    const { BatchProcessMatchingProcessor } = await import(
      "./inbox/batch-process-matching"
    );
    return new BatchProcessMatchingProcessor();
  },
  "cancellation-email-followup": async () => {
    const { CancellationEmailFollowupProcessor } = await import(
      "./teams/cancellation-email-followup"
    );
    return new CancellationEmailFollowupProcessor();
  },
  "cancellation-email-immediate": async () => {
    const { CancellationEmailsProcessor } = await import(
      "./teams/cancellation-emails"
    );
    return new CancellationEmailsProcessor();
  },
  "classify-document": async () => {
    const { ClassifyDocumentProcessor } = await import(
      "./documents/classify-document"
    );
    return new ClassifyDocumentProcessor();
  },
  "classify-image": async () => {
    const { ClassifyImageProcessor } = await import(
      "./documents/classify-image"
    );
    return new ClassifyImageProcessor();
  },
  "delete-team": async () => {
    const { DeleteTeamProcessor } = await import("./teams/delete-team");
    return new DeleteTeamProcessor();
  },
  "dispatch-insights": async () => {
    const { DispatchInsightsProcessor } = await import(
      "./insights/dispatch-insights"
    );
    return new DispatchInsightsProcessor();
  },
  "embed-document-tags": async () => {
    const { EmbedDocumentTagsProcessor } = await import(
      "./documents/embed-document-tags"
    );
    return new EmbedDocumentTagsProcessor();
  },
  "enrich-customer": async () => {
    const { EnrichCustomerProcessor } = await import(
      "./customers/enrich-customer"
    );
    return new EnrichCustomerProcessor();
  },
  "enrich-transactions": async () => {
    const { EnrichTransactionProcessor } = await import(
      "./transactions/enrich-transaction"
    );
    return new EnrichTransactionProcessor();
  },
  "export-team-data": async () => {
    const { ExportTeamDataProcessor } = await import(
      "./transactions/export-team-data"
    );
    return new ExportTeamDataProcessor();
  },
  "export-to-accounting": async () => {
    const { ExportTransactionsProcessor } = await import(
      "./accounting/export-transactions"
    );
    return new ExportTransactionsProcessor();
  },
  "export-transactions": async () => {
    const { ExportTransactionsProcessor } = await import(
      "./transactions/export"
    );
    return new ExportTransactionsProcessor();
  },
  "generate-invoice": async () => {
    const { GenerateInvoiceProcessor } = await import(
      "./invoices/generate-invoice"
    );
    return new GenerateInvoiceProcessor();
  },
  "generate-team-insights": async () => {
    const { GenerateInsightsProcessor } = await import(
      "./insights/generate-team-insights"
    );
    return new GenerateInsightsProcessor();
  },
  "import-transactions": async () => {
    const { ImportTransactionsProcessor } = await import(
      "./transactions/import-transactions"
    );
    return new ImportTransactionsProcessor();
  },
  "initial-setup": async () => {
    const { InitialSetupProcessor } = await import("./inbox/initial-setup");
    return new InitialSetupProcessor();
  },
  "invoice-recurring-scheduler": async () => {
    const { InvoiceRecurringSchedulerProcessor } = await import(
      "./invoices/generate-recurring"
    );
    return new InvoiceRecurringSchedulerProcessor();
  },
  "invoice-upcoming-notification": async () => {
    const { InvoiceUpcomingNotificationProcessor } = await import(
      "./invoices/upcoming-notification"
    );
    return new InvoiceUpcomingNotificationProcessor();
  },
  "match-transactions-bidirectional": async () => {
    const { MatchTransactionsBidirectionalProcessor } = await import(
      "./inbox/match-transactions-bidirectional"
    );
    return new MatchTransactionsBidirectionalProcessor();
  },
  "no-match-scheduler": async () => {
    const { NoMatchSchedulerProcessor } = await import(
      "./inbox/no-match-scheduler"
    );
    return new NoMatchSchedulerProcessor();
  },
  notification: async () => {
    const { NotificationProcessor } = await import(
      "./notifications/notification"
    );
    return new NotificationProcessor();
  },
  "payment-issue": async () => {
    const { PaymentIssueProcessor } = await import("./teams/payment-issue");
    return new PaymentIssueProcessor();
  },
  "process-attachment": async () => {
    const { ProcessAttachmentProcessor } = await import(
      "./inbox/process-attachment"
    );
    return new ProcessAttachmentProcessor();
  },
  "process-document": async () => {
    const { ProcessDocumentProcessor } = await import(
      "./documents/process-document"
    );
    return new ProcessDocumentProcessor();
  },
  "process-export": async () => {
    const { ProcessExportProcessor } = await import(
      "./transactions/process-export"
    );
    return new ProcessExportProcessor();
  },
  "process-transaction-attachment": async () => {
    const { ProcessTransactionAttachmentProcessor } = await import(
      "./transactions/process-attachment"
    );
    return new ProcessTransactionAttachmentProcessor();
  },
  "rates-scheduler": async () => {
    const { RatesSchedulerProcessor } = await import("./rates/rates-scheduler");
    return new RatesSchedulerProcessor();
  },
  "schedule-invoice": async () => {
    const { ScheduleInvoiceProcessor } = await import(
      "./invoices/schedule-invoice"
    );
    return new ScheduleInvoiceProcessor();
  },
  "send-invoice-email": async () => {
    const { SendInvoiceEmailProcessor } = await import(
      "./invoices/send-invoice-email"
    );
    return new SendInvoiceEmailProcessor();
  },
  "send-invoice-reminder": async () => {
    const { SendInvoiceReminderProcessor } = await import(
      "./invoices/send-invoice-reminder"
    );
    return new SendInvoiceReminderProcessor();
  },
  "slack-upload": async () => {
    const { SlackUploadProcessor } = await import("./inbox/slack-upload");
    return new SlackUploadProcessor();
  },
  "sync-accounting-attachments": async () => {
    const { SyncAttachmentsProcessor } = await import(
      "./accounting/sync-attachments"
    );
    return new SyncAttachmentsProcessor();
  },
  "sync-institutions": async () => {
    const { SyncInstitutionsProcessor } = await import(
      "./institutions/sync-institutions"
    );
    return new SyncInstitutionsProcessor();
  },
  "sync-scheduler": async () => {
    const { SyncSchedulerProcessor } = await import("./inbox/sync-scheduler");
    return new SyncSchedulerProcessor();
  },
  "update-account-base-currency": async () => {
    const { UpdateAccountBaseCurrencyProcessor } = await import(
      "./transactions/update-account-base-currency"
    );
    return new UpdateAccountBaseCurrencyProcessor();
  },
  "update-base-currency": async () => {
    const { UpdateBaseCurrencyProcessor } = await import(
      "./transactions/update-base-currency"
    );
    return new UpdateBaseCurrencyProcessor();
  },
};

export function getEnabledProcessorNames(
  features: WorkerFeatures = getWorkerFeatures(),
): WorkerJobName[] {
  return (Object.keys(processorLoaders) as WorkerJobName[]).filter((jobName) =>
    isWorkerJobEnabled(jobName, features),
  );
}

export async function loadProcessor(
  jobName: WorkerJobName,
): Promise<WorkerProcessor> {
  const loader = processorLoaders[jobName];
  if (!loader) {
    throw new Error(`Unknown worker processor: ${jobName}`);
  }

  return loader();
}
