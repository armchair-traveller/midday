import { MemoryTtlCache } from "./memory-cache";
import { teamPermissionsCache } from "./team-permissions-cache";

// Short-TTL in-memory cache for team membership checks (single-owner deployment)
const cache = new MemoryTtlCache("team", {
  defaultTTLSeconds: 60,
  maxSize: 500,
});

export const teamCache = {
  get: (key: string): Promise<boolean | undefined> => cache.get<boolean>(key),
  set: (key: string, value: boolean): Promise<void> => cache.set(key, value),
  delete: (key: string): Promise<void> => cache.delete(key),

  /**
   * Invalidate all team-related cache entries for a user.
   * Call this whenever team membership or active team changes.
   * Clears: per-team access cache and REST permissions cache.
   */
  invalidateForUser: (
    userId: string,
    teamId?: string | null,
  ): Promise<void> => {
    const deletes: Promise<void>[] = [
      teamPermissionsCache.delete(`user:${userId}:team`),
    ];

    if (teamId) {
      deletes.push(cache.delete(`user:${userId}:team:${teamId}`));
    }

    return Promise.all(deletes).then(() => undefined);
  },
};
