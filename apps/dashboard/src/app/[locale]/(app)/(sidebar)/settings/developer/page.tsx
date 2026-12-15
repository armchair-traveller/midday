import { Skeleton } from "@midday/ui/skeleton";
import type { Metadata } from "next";
import { ErrorBoundary } from "next/dist/client/components/error-boundary";
import { Suspense } from "react";
import { ErrorFallback } from "@/components/error-fallback";
import { CreateApiKeyModal } from "@/components/modals/create-api-key-modal";
import { DeleteApiKeyModal } from "@/components/modals/delete-api-key-modal";
import { EditApiKeyModal } from "@/components/modals/edit-api-key-modal";
import { DataTable } from "@/components/tables/api-keys";
import { HydrateClient, prefetch, trpc } from "@/trpc/server";

export const metadata: Metadata = {
  title: "Developer | Midday",
};

function ApiKeysSkeleton() {
  return (
    <div className="w-full space-y-4">
      <div className="flex items-center justify-between pb-4">
        <div className="space-y-2">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-4 w-80" />
        </div>
        <Skeleton className="h-9 w-32" />
      </div>
      <div className="space-y-3">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-12 w-full" />
        ))}
      </div>
    </div>
  );
}

export default async function Page() {
  prefetch(trpc.apiKeys.get.queryOptions());

  return (
    <HydrateClient>
      <div className="space-y-12">
        <ErrorBoundary errorComponent={ErrorFallback}>
          <Suspense fallback={<ApiKeysSkeleton />}>
            <DataTable />
          </Suspense>
        </ErrorBoundary>
      </div>

      <EditApiKeyModal />
      <DeleteApiKeyModal />
      <CreateApiKeyModal />
    </HydrateClient>
  );
}
