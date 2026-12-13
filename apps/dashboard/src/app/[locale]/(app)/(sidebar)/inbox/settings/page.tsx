import type { Metadata } from "next";
import { InboxBlocklistSettings } from "@/components/inbox/inbox-blocklist-settings";
import { prefetch, trpc } from "@/trpc/server";

export const metadata: Metadata = {
  title: "Inbox Settings | Midday",
};

export default async function Page() {
  prefetch(trpc.inbox.blocklist.get.queryOptions());

  return (
    <div className="max-w-[800px]">
      <main className="mt-8">
        <div className="space-y-12">
          <InboxBlocklistSettings />
        </div>
      </main>
    </div>
  );
}
