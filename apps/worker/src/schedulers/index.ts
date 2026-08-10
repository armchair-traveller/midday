import {
  getWorkerFeatures,
  isWorkerJobEnabled,
  type WorkerFeatures,
} from "../config/features";
import type {
  DynamicSchedulerTemplate,
  StaticSchedulerConfig,
} from "../types/scheduler-config";
import {
  inboxDynamicSchedulerTemplates,
  inboxStaticSchedulers,
} from "./inbox.config";
import { insightsStaticSchedulers } from "./insights.config";
import { institutionsStaticSchedulers } from "./institutions.config";
import { invoicesStaticSchedulers } from "./invoices.config";
import { notificationsStaticSchedulers } from "./notifications.config";
import { ratesStaticSchedulers } from "./rates.config";

/**
 * All static scheduler configurations
 * Add new static scheduler configs here to automatically register them
 */
export function getStaticSchedulerConfigs(
  features: WorkerFeatures = getWorkerFeatures(),
): StaticSchedulerConfig[] {
  return [
    ...inboxStaticSchedulers,
    ...institutionsStaticSchedulers,
    ...invoicesStaticSchedulers,
    ...notificationsStaticSchedulers,
    ...ratesStaticSchedulers,
    ...insightsStaticSchedulers,
  ].filter((config) => isWorkerJobEnabled(config.jobName, features));
}

export const staticSchedulerConfigs = getStaticSchedulerConfigs();

/**
 * All dynamic scheduler templates
 * Add new dynamic scheduler templates here
 * Note: Accounting auto-sync has been removed in favor of manual export only
 */
export function getDynamicSchedulerTemplates(
  features: WorkerFeatures = getWorkerFeatures(),
): DynamicSchedulerTemplate[] {
  return inboxDynamicSchedulerTemplates.filter((config) =>
    isWorkerJobEnabled(config.jobName, features),
  );
}

export const dynamicSchedulerTemplates = getDynamicSchedulerTemplates();
