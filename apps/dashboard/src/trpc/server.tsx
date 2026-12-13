import "server-only";

import { createApiApp } from "@midday/api/app";
import type { AppRouter } from "@midday/api/trpc/routers/_app";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { createTRPCClient, httpLink, loggerLink } from "@trpc/client";
import {
  createTRPCOptionsProxy,
  type TRPCQueryOptions,
} from "@trpc/tanstack-react-query";
import { cache } from "react";
import superjson from "superjson";
import { makeQueryClient } from "./query-client";
import {
  buildTRPCRequestHeaders,
  getForcePrimaryFromCookies,
  getServerRequestContext,
} from "./request-context";

// IMPORTANT: Create a stable getter for the query client that
//            will return the same client during the same request.
export const getQueryClient = cache(makeQueryClient);

const INTERNAL_TRPC_URL = "http://internal/api/trpc";

let inProcessApiApp: ReturnType<typeof createApiApp> | null = null;

function getInProcessApiApp() {
  if (!inProcessApiApp) {
    inProcessApiApp = createApiApp({ basePath: "/api" });
  }
  return inProcessApiApp;
}

function fetchInProcess(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const request =
    input instanceof Request && !init ? input : new Request(input, init);
  return Promise.resolve(getInProcessApiApp().fetch(request));
}

export const trpc = createTRPCOptionsProxy<AppRouter>({
  queryClient: getQueryClient,
  client: createTRPCClient({
    links: [
      httpLink({
        url: INTERNAL_TRPC_URL,
        transformer: superjson,
        fetch: fetchInProcess,
        async headers() {
          const requestContext = await getServerRequestContext();

          const forcePrimary = getForcePrimaryFromCookies(
            requestContext.cookieStore,
          );

          return buildTRPCRequestHeaders({
            session: requestContext.session,
            forcePrimary,
            location: requestContext.location,
            traceHeaders: requestContext.traceHeaders,
          });
        },
      }),
      loggerLink({
        enabled: (opts) =>
          process.env.NODE_ENV === "development" ||
          (opts.direction === "down" && opts.result instanceof Error),
      }),
    ],
  }),
});

export function HydrateClient(props: { children: React.ReactNode }) {
  const queryClient = getQueryClient();

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {props.children}
    </HydrationBoundary>
  );
}

export function prefetch<T extends ReturnType<TRPCQueryOptions<any>>>(
  queryOptions: T,
) {
  const queryClient = getQueryClient();

  if (queryOptions.queryKey[1]?.type === "infinite") {
    void queryClient.prefetchInfiniteQuery(queryOptions as any).catch(() => {
      // Avoid unhandled promise rejections from fire-and-forget prefetches.
    });
  } else {
    void queryClient.prefetchQuery(queryOptions).catch(() => {
      // Avoid unhandled promise rejections from fire-and-forget prefetches.
    });
  }
}

export function batchPrefetch<T extends ReturnType<TRPCQueryOptions<any>>>(
  queryOptionsArray: T[],
) {
  const queryClient = getQueryClient();

  for (const queryOptions of queryOptionsArray) {
    if (queryOptions.queryKey[1]?.type === "infinite") {
      void queryClient.prefetchInfiniteQuery(queryOptions as any).catch(() => {
        // Avoid unhandled promise rejections from fire-and-forget prefetches.
      });
    } else {
      void queryClient.prefetchQuery(queryOptions).catch(() => {
        // Avoid unhandled promise rejections from fire-and-forget prefetches.
      });
    }
  }
}

/**
 * Get a tRPC client for server-side API routes and actions.
 * Delegates directly to the in-process Hono app to avoid HTTP loopback
 * and Vercel Preview Protection 401 errors.
 */
export async function getTRPCClient(options?: { forcePrimary?: boolean }) {
  const requestContext = await getServerRequestContext();

  const shouldForcePrimary =
    options?.forcePrimary ||
    getForcePrimaryFromCookies(requestContext.cookieStore);

  return createTRPCClient<AppRouter>({
    links: [
      httpLink({
        url: INTERNAL_TRPC_URL,
        transformer: superjson,
        fetch: fetchInProcess,
        headers: buildTRPCRequestHeaders({
          session: requestContext.session,
          forcePrimary: shouldForcePrimary,
          location: requestContext.location,
          traceHeaders: requestContext.traceHeaders,
        }),
      }),
    ],
  });
}
