import { MemoryTtlCache } from "./memory-cache";

// Short-TTL in-memory cache for user records
const cache = new MemoryTtlCache("user", {
  defaultTTLSeconds: 60,
  maxSize: 500,
});

export const userCache = {
  get: <T = any>(key: string): Promise<T | undefined> => cache.get<T>(key),
  set: (key: string, value: unknown): Promise<void> => cache.set(key, value),
  delete: (key: string): Promise<void> => cache.delete(key),
};
