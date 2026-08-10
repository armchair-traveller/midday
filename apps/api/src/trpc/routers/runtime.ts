import { createTRPCRouter, publicProcedure } from "@api/trpc/init";
import { isRuntimeFeatureEnabled } from "@api/utils/runtime-features";

export const runtimeRouter = createTRPCRouter({
  capabilities: publicProcedure.query(() => ({
    accounting: isRuntimeFeatureEnabled("accounting"),
    ai: isRuntimeFeatureEnabled("ai"),
    banking: isRuntimeFeatureEnabled("banking"),
    billing: false as const,
    bots: isRuntimeFeatureEnabled("bots"),
    inboxProviders: isRuntimeFeatureEnabled("inboxProviders"),
    recurringInvoices: isRuntimeFeatureEnabled("recurringInvoices"),
    upcomingNotifications: isRuntimeFeatureEnabled("upcomingNotifications"),
  })),
});
