import type { Metadata } from "next";
import { InboxBlocklistSettings } from "@/components/inbox/inbox-blocklist-settings";
import { InboxConnectedAccounts } from "@/components/inbox/inbox-connected-accounts";
import { InboxDisabled } from "@/components/inbox/inbox-disabled";
import { InboxEmailSettings } from "@/components/inbox/inbox-email-settings";
import { getQueryClient, prefetch, trpc } from "@/trpc/server";
import { hasInboxSurface } from "@/utils/runtime-ui";

export const metadata: Metadata = {
  title: "Inbox Settings | Midday",
};

export default async function Page() {
  const queryClient = getQueryClient();
  const capabilities = await queryClient
    .fetchQuery(trpc.runtime.capabilities.queryOptions())
    .catch(() => null);

  if (!capabilities || !hasInboxSurface(capabilities)) {
    return <InboxDisabled />;
  }

  prefetch(trpc.inboxAccounts.get.queryOptions());
  prefetch(trpc.inbox.blocklist.get.queryOptions());

  return (
    <div className="max-w-[800px]">
      <main className="mt-8">
        <div className="space-y-12">
          <InboxEmailSettings />
          <InboxBlocklistSettings />
          <InboxConnectedAccounts />
        </div>
      </main>
    </div>
  );
}
