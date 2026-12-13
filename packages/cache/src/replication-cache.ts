/**
 * No-op replication lag cache adapter.
 *
 * Hosted single-primary Supabase Postgres has no read replicas, so tracking
 * post-mutation read-after-write windows is unnecessary.
 */
export const replicationCache = {
  get: async (_key: string): Promise<number | undefined> => undefined,
  set: async (_key: string): Promise<void> => {},
  delete: async (_key: string): Promise<void> => {},
};
