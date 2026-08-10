export const runtimeFeatureEnvironment = {
  accounting: "MIDDAY_ACCOUNTING_ENABLED",
  ai: "MIDDAY_AI_ENABLED",
  banking: "MIDDAY_BANKING_ENABLED",
  bots: "MIDDAY_BOTS_ENABLED",
  inboxProviders: "MIDDAY_INBOX_PROVIDERS_ENABLED",
  recurringInvoices: "MIDDAY_RECURRING_INVOICES_ENABLED",
  upcomingNotifications: "MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED",
} as const;

export type RuntimeFeature = keyof typeof runtimeFeatureEnvironment;

export function isExactOptInEnabled(value: string | undefined) {
  return value === "true";
}

export function isRuntimeFeatureEnabled(
  feature: RuntimeFeature,
  environment: Record<string, string | undefined> = process.env,
) {
  return isExactOptInEnabled(environment[runtimeFeatureEnvironment[feature]]);
}

export function runtimeFeatureDisabledMessage(feature: RuntimeFeature) {
  const environmentVariable = runtimeFeatureEnvironment[feature];

  return `${feature} integrations are disabled. Set ${environmentVariable}=true to enable them.`;
}
