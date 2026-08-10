import type {
  InvoiceOverduePayload,
  InvoicePaidPayload,
  MatchPayload,
  ProviderNotificationType,
  RecurringInvoiceUpcomingPayload,
  SendToProvidersOptions,
  TransactionPayload,
} from "@midday/bot";
import type { Database } from "@midday/db/client";
import { isWorkerFeatureEnabled } from "../config/features";

type ProviderPayload =
  | InvoiceOverduePayload
  | InvoicePaidPayload
  | MatchPayload
  | RecurringInvoiceUpcomingPayload
  | TransactionPayload;

type SendToProviders = (
  db: Database,
  teamId: string,
  type: ProviderNotificationType,
  payload: ProviderPayload,
  options?: SendToProvidersOptions,
) => Promise<void>;

/**
 * Bot providers are loaded only after the explicit feature gate. This avoids
 * importing Slack/WhatsApp/Telegram clients in the default local runtime.
 */
export async function sendToProviders(
  db: Database,
  teamId: string,
  type: ProviderNotificationType,
  payload: ProviderPayload,
  options?: SendToProvidersOptions,
): Promise<void> {
  if (!isWorkerFeatureEnabled("bots")) {
    return;
  }

  const bot = await import("@midday/bot");
  const send = bot.sendToProviders as SendToProviders;
  await send(db, teamId, type, payload, options);
}

export type {
  InvoiceOverduePayload,
  InvoicePaidPayload,
  MatchPayload,
  ProviderNotificationType,
  RecurringInvoiceUpcomingPayload,
  SendToProvidersOptions,
  TransactionPayload,
};
