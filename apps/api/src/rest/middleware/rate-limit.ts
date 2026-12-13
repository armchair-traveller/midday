import type { Env, Context as HonoContext, MiddlewareHandler } from "hono";
import { defineMiddleware } from "hono/handler";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export interface RateLimitInfo {
  limit: number;
  used: number;
  remaining: number;
  resetTime: Date;
}

declare module "hono" {
  interface ContextVariableMap {
    rateLimit?: RateLimitInfo;
  }
}

export interface RateLimiterOptions<E extends Env = Env> {
  /** Fixed window duration in milliseconds. */
  windowMs: number;
  /** Maximum requests allowed per key within the window. */
  limit: number | ((c: HonoContext<E>) => number | Promise<number>);
  /** Derives the bucket key for the incoming request. */
  keyGenerator: (c: HonoContext<E>) => string | Promise<string>;
  /** Optional custom handler invoked when the limit is exceeded. */
  handler?: (c: HonoContext<E>) => Response | Promise<Response>;
  /** HTTP status code for the default exceeded response (default: 429). */
  statusCode?: ContentfulStatusCode;
  /** Error message for the default exceeded response. */
  message?: string;
  /** Maximum entries retained in memory before pruning/eviction (default: 10_000). */
  maxEntries?: number;
  /** Optional clock provider for deterministic testing (default: Date.now). */
  now?: () => number;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_ENTRIES = 10_000;

/**
 * Native Hono v5 fixed-window in-memory rate limiter with bounded storage and
 * lazy expiration cleanup (no background timers — safe for serverless and Bun).
 */
export function rateLimiter<E extends Env = Env>(
  options: RateLimiterOptions<E>,
): MiddlewareHandler<E> {
  const {
    windowMs,
    limit,
    keyGenerator,
    handler,
    statusCode = 429,
    message = "Rate limit exceeded",
    maxEntries = DEFAULT_MAX_ENTRIES,
    now = Date.now,
  } = options;

  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new RangeError("rateLimiter windowMs must be a positive number");
  }

  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new RangeError("rateLimiter maxEntries must be a positive integer");
  }

  const store = new Map<string, RateLimitEntry>();
  let nextSweepAt = now() + windowMs;

  const sweepExpired = (currentTime: number) => {
    for (const [entryKey, entry] of store) {
      if (entry.resetAt <= currentTime) {
        store.delete(entryKey);
      }
    }
    nextSweepAt = currentTime + windowMs;
  };

  return defineMiddleware<E>(async (c, next) => {
    const currentTime = now();

    if (store.size > 0 && currentTime >= nextSweepAt) {
      sweepExpired(currentTime);
    }

    const key = await keyGenerator(c);
    const resolvedLimit = typeof limit === "function" ? await limit(c) : limit;
    const maxRequests = Math.max(0, Math.floor(resolvedLimit));

    let entry = store.get(key);
    if (entry && entry.resetAt <= currentTime) {
      store.delete(key);
      entry = undefined;
    }

    if (!entry) {
      if (store.size >= maxEntries) {
        sweepExpired(currentTime);
      }
      while (store.size >= maxEntries) {
        const oldestKey = store.keys().next().value;
        if (oldestKey === undefined) break;
        store.delete(oldestKey);
      }
      entry = {
        count: 1,
        resetAt: currentTime + windowMs,
      };
      store.set(key, entry);
    } else {
      entry.count += 1;
    }

    const remaining = Math.max(0, maxRequests - entry.count);
    const resetSeconds = Math.max(
      0,
      Math.ceil((entry.resetAt - currentTime) / 1000),
    );
    const info: RateLimitInfo = {
      limit: maxRequests,
      used: entry.count,
      remaining,
      resetTime: new Date(entry.resetAt),
    };

    const applyHeaders = () => {
      c.header("RateLimit-Limit", String(maxRequests));
      c.header("RateLimit-Remaining", String(remaining));
      c.header("RateLimit-Reset", String(resetSeconds));
    };

    c.set("rateLimit", info);

    if (entry.count > maxRequests) {
      applyHeaders();
      c.header("Retry-After", String(resetSeconds));

      if (handler) {
        return handler(c);
      }

      return c.json(
        {
          code: "RATE_LIMIT_EXCEEDED",
          error: message,
        },
        statusCode,
      );
    }

    applyHeaders();
    await next();

    // Downstream handlers returning a standalone Response (e.g. streams)
    // bypass Hono's preparedHeaders, so apply rate-limit headers if absent.
    if (c.res && !c.res.headers.has("RateLimit-Limit")) {
      applyHeaders();
    }
  });
}
