interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

export interface MemoryTtlCacheOptions {
  /** Default TTL in seconds (default: 60) */
  defaultTTLSeconds?: number;
  /** Maximum number of entries retained in memory (default: 500) */
  maxSize?: number;
  /** Optional clock for deterministic testing */
  now?: () => number;
}

/**
 * Lightweight, pure-JS bounded in-memory TTL cache.
 * Zero Redis dependencies, zero Bun-specific imports — safe for Node.js & Vercel serverless.
 */
export class MemoryTtlCache {
  private readonly prefix: string;
  private readonly defaultTTLSeconds: number;
  private readonly maxSize: number;
  private readonly now: () => number;
  private readonly store = new Map<string, CacheEntry>();

  constructor(prefix: string, options: MemoryTtlCacheOptions = {}) {
    this.prefix = prefix;
    this.defaultTTLSeconds = options.defaultTTLSeconds ?? 60;
    this.maxSize = Math.max(1, options.maxSize ?? 500);
    this.now = options.now ?? Date.now;
  }

  private getKey(key: string): string {
    return `${this.prefix}:${key}`;
  }

  private pruneExpired(currentTime: number): void {
    for (const [k, entry] of this.store) {
      if (entry.expiresAt <= currentTime) {
        this.store.delete(k);
      }
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    const fullKey = this.getKey(key);
    const entry = this.store.get(fullKey);

    if (!entry) {
      return undefined;
    }

    if (entry.expiresAt <= this.now()) {
      this.store.delete(fullKey);
      return undefined;
    }

    // Refresh recency order for LRU-like eviction
    this.store.delete(fullKey);
    this.store.set(fullKey, entry);

    return entry.value as T;
  }

  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    const fullKey = this.getKey(key);
    const ttl = ttlSeconds ?? this.defaultTTLSeconds;

    if (ttl <= 0) {
      this.store.delete(fullKey);
      return;
    }

    const currentTime = this.now();

    // Remove existing entry first so re-insertion updates recency
    this.store.delete(fullKey);

    if (this.store.size >= this.maxSize) {
      this.pruneExpired(currentTime);
    }

    while (this.store.size >= this.maxSize) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }

    this.store.set(fullKey, {
      value,
      expiresAt: currentTime + ttl * 1000,
    });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(this.getKey(key));
  }

  async getOrSet<T>(
    key: string,
    ttlSeconds: number,
    fn: () => Promise<T>,
  ): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== undefined) {
      return cached;
    }

    const result = await fn();
    await this.set(key, result, ttlSeconds);
    return result;
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
