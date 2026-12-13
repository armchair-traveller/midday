import { MemoryTtlCache } from "./memory-cache";

// Short-TTL in-memory cache for active team lookup in REST middleware
const cache = new MemoryTtlCache("team-permissions", {
  defaultTTLSeconds: 60,
  maxSize: 500,
});

export const teamPermissionsCache = {
  get: (key: string): Promise<string | undefined> => cache.get<string>(key),
  set: (key: string, value: string): Promise<void> => cache.set(key, value),
  delete: (key: string): Promise<void> => cache.delete(key),
};
