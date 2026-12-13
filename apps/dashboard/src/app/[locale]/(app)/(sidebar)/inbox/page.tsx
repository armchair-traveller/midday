import type { Metadata } from "next";
import { ErrorBoundary } from "next/dist/client/components/error-boundary";
import type { SearchParams } from "nuqs";
import { Suspense } from "react";
import { ErrorFallback } from "@/components/error-fallback";
import { Inbox } from "@/components/inbox";
import { InboxGetStarted } from "@/components/inbox/inbox-get-started";
import { InboxViewSkeleton } from "@/components/inbox/inbox-skeleton";
import { InboxView } from "@/components/inbox/inbox-view";
import { loadInboxFilterParams } from "@/hooks/use-inbox-filter-params";
import { loadInboxParams } from "@/hooks/use-inbox-params";
import { getQueryClient, HydrateClient, trpc } from "@/trpc/server";

export const metadata: Metadata = {
  title: "Inbox | Midday",
};

type Props = {
  searchParams: Promise<SearchParams>;
};

export default async function Page(props: Props) {
  const queryClient = getQueryClient();
  const searchParams = await props.searchParams;
  const filter = loadInboxFilterParams(searchParams);
  const params = loadInboxParams(searchParams);

  const data = await queryClient
    .fetchInfiniteQuery(
      trpc.inbox.get.infiniteQueryOptions(
        {
          order: params.inboxOrder,
          sort: params.inboxSort,
          ...filter,
          tab: filter.tab ?? "all",
        },
        {
          getNextPageParam: ({ meta }) => meta?.cursor,
        },
      ),
    )
    .catch(() => null);

  const hasInboxItems = (data?.pages?.[0]?.data?.length ?? 0) > 0;
  // Exclude 'tab' from filter check since it's a navigation param, not a filter
  const hasFilter = Object.entries(filter).some(
    ([key, value]) => key !== "tab" && value !== null,
  );

  if (!hasInboxItems && !hasFilter) {
    return <InboxGetStarted />;
  }

  return (
    <HydrateClient>
      <Inbox>
        <ErrorBoundary errorComponent={ErrorFallback}>
          <Suspense fallback={<InboxViewSkeleton />}>
            <InboxView />
          </Suspense>
        </ErrorBoundary>
      </Inbox>
    </HydrateClient>
  );
}
