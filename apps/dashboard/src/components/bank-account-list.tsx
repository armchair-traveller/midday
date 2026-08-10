"use client";

import { Button } from "@midday/ui/button";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { parseAsBoolean, parseAsString, useQueryStates } from "nuqs";
import { useRuntimeCapabilities } from "@/hooks/use-runtime-capabilities";
import { useTRPC } from "@/trpc/client";
import { AddAccountButton } from "./add-account-button";
import { BankAccountListSkeleton } from "./bank-account-list-skeleton";
import { BankConnections } from "./bank-connections";
import { ManualAccounts } from "./manual-accounts";

function AccountAction({ bankingEnabled }: { bankingEnabled: boolean }) {
  const [_, setParams] = useQueryStates({
    step: parseAsString,
    hide: parseAsBoolean,
  });

  if (bankingEnabled) {
    return <AddAccountButton />;
  }

  return (
    <Button onClick={() => setParams({ step: "import", hide: true })}>
      Import transactions
    </Button>
  );
}

function EmptyState({ bankingEnabled }: { bankingEnabled: boolean }) {
  return (
    <div className="flex items-center justify-center border-b pb-24">
      <div className="flex flex-col items-center mt-24">
        <div className="text-center mb-6 space-y-2">
          <h2 className="font-medium text-lg">No bank accounts</h2>
          <p className="text-[#606060] text-sm">
            {bankingEnabled ? (
              <>
                Connect your bank account to automatically <br />
                import transactions and track your finances.
              </>
            ) : (
              <>
                Import a CSV file to create a manual account <br />
                and start tracking your finances.
              </>
            )}
          </p>
        </div>

        <AccountAction bankingEnabled={bankingEnabled} />
      </div>
    </div>
  );
}

export function BankAccountList() {
  const trpc = useTRPC();
  const { capabilities, isPending: capabilitiesPending } =
    useRuntimeCapabilities();

  const { data: connections, isPending: connectionsPending } = useQuery({
    ...trpc.bankConnections.get.queryOptions(),
    enabled: capabilities.banking,
  });

  const { data: manualAccounts } = useSuspenseQuery(
    trpc.bankAccounts.get.queryOptions({
      manual: true,
    }),
  );

  const hasConnections = capabilities.banking && Boolean(connections?.length);
  const hasManualAccounts = Boolean(manualAccounts?.length);

  if (capabilitiesPending || (capabilities.banking && connectionsPending)) {
    return <BankAccountListSkeleton />;
  }

  if (!hasConnections && !hasManualAccounts) {
    return <EmptyState bankingEnabled={capabilities.banking} />;
  }

  return (
    <>
      {capabilities.banking && <BankConnections />}
      <ManualAccounts />
      <div className="flex justify-end border-t pt-4 mt-6">
        <AccountAction bankingEnabled={capabilities.banking} />
      </div>
    </>
  );
}
