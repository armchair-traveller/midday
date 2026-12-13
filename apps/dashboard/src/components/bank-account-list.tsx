"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import { useTRPC } from "@/trpc/client";
import { AddAccountButton } from "./add-account-button";
import { ManualAccounts } from "./manual-accounts";

function EmptyState() {
  return (
    <div className="flex items-center justify-center border-b pb-24">
      <div className="flex flex-col items-center mt-24">
        <div className="text-center mb-6 space-y-2">
          <h2 className="font-medium text-lg">No accounts yet</h2>
          <p className="text-[#606060] text-sm">
            Create a manual account to track balances and <br />
            import CSV transactions.
          </p>
        </div>

        <AddAccountButton />
      </div>
    </div>
  );
}

export function BankAccountList() {
  const trpc = useTRPC();

  const { data: manualAccounts } = useSuspenseQuery(
    trpc.bankAccounts.get.queryOptions({
      manual: true,
    }),
  );

  const hasManualAccounts = manualAccounts && manualAccounts.length > 0;

  if (!hasManualAccounts) {
    return <EmptyState />;
  }

  return (
    <>
      <ManualAccounts />
      <div className="flex justify-end border-t pt-4 mt-6">
        <AddAccountButton />
      </div>
    </>
  );
}
