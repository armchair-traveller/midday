import type { Queue } from "bullmq";
import {
  getEnabledWorkerQueueNames,
  type WorkerQueueName,
} from "../config/features";
import type { QueueConfig } from "../types/queue-config";

type LoadedQueue = {
  config: QueueConfig;
  queue: Queue;
};

type QueueLoader = () => Promise<LoadedQueue>;

const queueLoaders: Record<WorkerQueueName, QueueLoader> = {
  accounting: async () => {
    const [{ accountingQueue }, { accountingQueueConfig }] = await Promise.all([
      import("./accounting"),
      import("./accounting.config"),
    ]);
    return { queue: accountingQueue, config: accountingQueueConfig };
  },
  customers: async () => {
    const [{ customersQueue }, { customersQueueConfig }] = await Promise.all([
      import("./customers"),
      import("./customers.config"),
    ]);
    return { queue: customersQueue, config: customersQueueConfig };
  },
  documents: async () => {
    const [{ documentsQueue }, { documentsQueueConfig }] = await Promise.all([
      import("./documents"),
      import("./documents.config"),
    ]);
    return { queue: documentsQueue, config: documentsQueueConfig };
  },
  inbox: async () => {
    const [{ inboxQueue }, { inboxQueueConfig }] = await Promise.all([
      import("./inbox"),
      import("./inbox.config"),
    ]);
    return { queue: inboxQueue, config: inboxQueueConfig };
  },
  "inbox-provider": async () => {
    const [{ inboxProviderQueue }, { inboxProviderQueueConfig }] =
      await Promise.all([import("./inbox-provider"), import("./inbox.config")]);
    return {
      queue: inboxProviderQueue,
      config: inboxProviderQueueConfig,
    };
  },
  insights: async () => {
    const [{ insightsQueue }, { insightsQueueConfig }] = await Promise.all([
      import("./insights"),
      import("./insights.config"),
    ]);
    return { queue: insightsQueue, config: insightsQueueConfig };
  },
  institutions: async () => {
    const [{ institutionsQueue }, { institutionsQueueConfig }] =
      await Promise.all([
        import("./institutions"),
        import("./institutions.config"),
      ]);
    return { queue: institutionsQueue, config: institutionsQueueConfig };
  },
  invoices: async () => {
    const [{ invoicesQueue }, { invoicesQueueConfig }] = await Promise.all([
      import("./invoices"),
      import("./invoices.config"),
    ]);
    return { queue: invoicesQueue, config: invoicesQueueConfig };
  },
  notifications: async () => {
    const [{ notificationsQueue }, { notificationsQueueConfig }] =
      await Promise.all([
        import("./notifications"),
        import("./notifications.config"),
      ]);
    return { queue: notificationsQueue, config: notificationsQueueConfig };
  },
  rates: async () => {
    const [{ ratesQueue }, { ratesQueueConfig }] = await Promise.all([
      import("./rates"),
      import("./rates.config"),
    ]);
    return { queue: ratesQueue, config: ratesQueueConfig };
  },
  teams: async () => {
    const [{ teamsQueue }, { teamsQueueConfig }] = await Promise.all([
      import("./teams"),
      import("./teams.config"),
    ]);
    return { queue: teamsQueue, config: teamsQueueConfig };
  },
  transactions: async () => {
    const [{ transactionsQueue }, { transactionsQueueConfig }] =
      await Promise.all([
        import("./transactions"),
        import("./transactions.config"),
      ]);
    return { queue: transactionsQueue, config: transactionsQueueConfig };
  },
};

const loadedQueues = await Promise.all(
  getEnabledWorkerQueueNames().map((queueName) => queueLoaders[queueName]()),
);

const queuesByName = new Map(
  loadedQueues.map(({ queue }) => [queue.name, queue] as const),
);

/** Queue configurations that get a BullMQ Worker in this process. */
export const queueConfigs: QueueConfig[] = loadedQueues.map(
  ({ config }) => config,
);

/** Queue instances exposed in Workbench and used by schedulers. */
export function getAllQueues(): Queue[] {
  return Array.from(queuesByName.values());
}

export function getQueueByName(queueName: string): Queue | undefined {
  return queuesByName.get(queueName);
}
