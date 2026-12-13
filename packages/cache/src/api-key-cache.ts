import type { ApiKey } from "@midday/db/queries";

/**
 * Fail-closed no-op cache adapter for API keys.
 *
 * In a serverless multi-instance deployment without shared Redis, caching API keys
 * in per-instance memory could allow a revoked key to stay valid on warm lambdas.
 * Always returning a cache miss guarantees immediate revocation via Postgres.
 */
export const apiKeyCache = {
  get: async (_key: string): Promise<ApiKey | undefined> => undefined,
  set: async (_key: string, _value: ApiKey): Promise<void> => {},
  delete: async (_key: string): Promise<void> => {},
};
