import type { Metadata } from "next";
import { ConnectedAccounts } from "@/components/connected-accounts";
import { HydrateClient, prefetch, trpc } from "@/trpc/server";

export const metadata: Metadata = {
  title: "Accounts | Midday",
};

export default async function Page() {
  prefetch(trpc.bankAccounts.get.queryOptions({ manual: true }));

  return (
    <HydrateClient>
      <div className="space-y-12">
        <ConnectedAccounts />
      </div>
    </HydrateClient>
  );
}
