import { Button } from "@midday/ui/button";
import type { Metadata } from "next";
import { ErrorBoundary } from "next/dist/client/components/error-boundary";
import Link from "next/link";
import { Suspense } from "react";
import { Apps } from "@/components/apps";
import { AppsSkeleton } from "@/components/apps.skeleton";
import { AppsHeader } from "@/components/apps-header";
import { ErrorFallback } from "@/components/error-fallback";
import {
  batchPrefetch,
  getQueryClient,
  HydrateClient,
  trpc,
} from "@/trpc/server";
import { hasAppsSurface } from "@/utils/runtime-ui";

export const metadata: Metadata = {
  title: "Apps | Midday",
};

export default async function Page() {
  const queryClient = getQueryClient();
  const capabilities = await queryClient
    .fetchQuery(trpc.runtime.capabilities.queryOptions())
    .catch(() => null);

  if (!capabilities || !hasAppsSurface(capabilities)) {
    return (
      <div className="mt-8 max-w-xl space-y-4">
        <div className="space-y-2">
          <h1 className="font-medium text-xl">Provider apps are disabled</h1>
          <p className="text-[#606060] text-sm">
            This installation has accounting, banking, inbox, messaging, and AI
            providers turned off. API keys and OAuth applications remain
            available in Developer settings.
          </p>
        </div>

        <Button asChild>
          <Link href="/settings/developer">Open Developer settings</Link>
        </Button>
      </div>
    );
  }

  batchPrefetch([
    trpc.apps.get.queryOptions(),
    trpc.oauthApplications.list.queryOptions(),
    trpc.oauthApplications.authorized.queryOptions(),
  ]);

  return (
    <HydrateClient>
      <div className="mt-4">
        <AppsHeader />

        <ErrorBoundary errorComponent={ErrorFallback}>
          <Suspense fallback={<AppsSkeleton />}>
            <Apps />
          </Suspense>
        </ErrorBoundary>
      </div>
    </HydrateClient>
  );
}
