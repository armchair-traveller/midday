import type { Metadata } from "next";
import { ConnectedAccounts } from "@/components/connected-accounts";
import { getQueryClient, prefetch, trpc } from "@/trpc/server";

export const metadata: Metadata = {
  title: "Accounts | Midday",
};

export default async function Page() {
  prefetch(trpc.bankAccounts.get.queryOptions({ manual: true }));

  const queryClient = getQueryClient();
  const capabilities = await queryClient
    .fetchQuery(trpc.runtime.capabilities.queryOptions())
    .catch(() => null);

  if (capabilities?.banking) {
    prefetch(trpc.bankConnections.get.queryOptions());
  }

  return (
    <div className="space-y-12">
      <ConnectedAccounts />
    </div>
  );
}
