import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "@/trpc/client";

export type RuntimeCapabilities = {
  accounting: boolean;
  ai: boolean;
  banking: boolean;
  billing: boolean;
  bots: boolean;
  inboxProviders: boolean;
  recurringInvoices: boolean;
  upcomingNotifications: boolean;
};

const disabledCapabilities: RuntimeCapabilities = {
  accounting: false,
  ai: false,
  banking: false,
  billing: false,
  bots: false,
  inboxProviders: false,
  recurringInvoices: false,
  upcomingNotifications: false,
};

export function useRuntimeCapabilities() {
  const trpc = useTRPC();
  const query = useQuery(trpc.runtime.capabilities.queryOptions());

  return {
    ...query,
    capabilities: query.data ?? disabledCapabilities,
  };
}
