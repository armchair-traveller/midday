"use client";

import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "@/trpc/client";

export type InlineJobStatus =
  | "completed"
  | "failed"
  | "active"
  | "waiting"
  | "delayed"
  | "unknown";

type JobStatusPayload = {
  status?: string;
  progress?: number;
  progressStep?: string;
  result?: unknown;
  error?: string;
};

export function extractInlineJobPayload(data: unknown): {
  id?: string;
  status?: InlineJobStatus;
  result?: unknown;
} {
  if (!data || typeof data !== "object") {
    return {};
  }

  const record = data as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : undefined;
  const rawStatus = record.status;
  const status: InlineJobStatus | undefined =
    rawStatus === "completed" ||
    rawStatus === "failed" ||
    rawStatus === "active" ||
    rawStatus === "waiting" ||
    rawStatus === "delayed" ||
    rawStatus === "unknown"
      ? rawStatus
      : undefined;

  const result = "result" in record ? record.result : record;
  return { id, status, result };
}

type UseJobStatusProps = {
  /** Job ID returned by mutation */
  jobId?: string;
  enabled?: boolean;
  /** Immediate inline status returned by serverless synchronous mutations */
  initialStatus?: InlineJobStatus;
  /** Immediate inline result payload returned by serverless synchronous mutations */
  initialResult?: unknown;
  refetchInterval?:
    | number
    | false
    | ((query: {
        state: {
          data?: JobStatusPayload;
          status: string;
        };
      }) => number | false);
};

/**
 * Hook for tracking job status.
 * Short-circuits immediately with zero network polling when a serverless
 * mutation completes inline (`initialStatus === "completed" | "failed"`), and
 * always stops polling once a polled job reaches a terminal state.
 */
export function useJobStatus({
  jobId,
  enabled = true,
  initialStatus,
  initialResult,
  refetchInterval,
}: UseJobStatusProps = {}) {
  const trpc = useTRPC();

  const isInlineTerminal =
    initialStatus === "completed" || initialStatus === "failed";
  const shouldPoll = enabled && !!jobId && !isInlineTerminal;

  const resolvedRefetchInterval = (query: {
    state: {
      data?: unknown;
      status: string;
    };
  }) => {
    const data = query.state.data as JobStatusPayload | undefined;
    const status = data?.status;
    if (status === "completed" || status === "failed") {
      return false;
    }
    if (query.state.status === "error") {
      return false;
    }
    if (typeof refetchInterval === "function") {
      return refetchInterval({
        state: {
          data,
          status: query.state.status,
        },
      });
    }
    if (refetchInterval === false) {
      return false;
    }
    return refetchInterval ?? 1000;
  };

  const {
    data: rawJobStatus,
    isLoading,
    error,
    refetch,
  } = useQuery({
    ...trpc.jobs.getStatus.queryOptions({ jobId: jobId! }),
    enabled: shouldPoll,
    refetchInterval: resolvedRefetchInterval,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    retry: false,
  });

  if (isInlineTerminal) {
    return {
      status: initialStatus,
      progress: initialStatus === "completed" ? 100 : undefined,
      progressStep: initialStatus === "completed" ? "completed" : undefined,
      result: initialResult,
      error: undefined,
      isLoading: false,
      queryError: null,
      refetch,
    };
  }

  const jobStatus = rawJobStatus as JobStatusPayload | undefined;

  return {
    status: jobStatus?.status ?? initialStatus,
    progress: jobStatus?.progress,
    progressStep: jobStatus?.progressStep,
    result: jobStatus?.result ?? initialResult,
    error: jobStatus?.error,
    isLoading,
    queryError: error,
    refetch,
  };
}
