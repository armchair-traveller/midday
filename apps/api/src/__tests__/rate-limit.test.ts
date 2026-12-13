import { describe, expect, test } from "bun:test";
import {
  type RateLimitInfo,
  rateLimiter,
} from "@api/rest/middleware/rate-limit";
import { Hono } from "hono";

describe("rateLimiter middleware", () => {
  test("allows requests under the limit, sets RateLimit headers, and populates context", async () => {
    let currentTime = 1_700_000_000_000;
    const app = new Hono();

    app.use(
      "*",
      rateLimiter({
        windowMs: 60_000,
        limit: 3,
        keyGenerator: (c) => c.req.header("x-user-id") ?? "anon",
        now: () => currentTime,
      }),
    );

    app.get("/test", (c) => {
      const info = c.get("rateLimit");
      return c.json({
        limit: info?.limit,
        used: info?.used,
        remaining: info?.remaining,
        resetTime: info?.resetTime.getTime(),
      });
    });

    const res1 = await app.request("/test", {
      headers: { "x-user-id": "user-1" },
    });
    expect(res1.status).toBe(200);
    expect(res1.headers.get("RateLimit-Limit")).toBe("3");
    expect(res1.headers.get("RateLimit-Remaining")).toBe("2");
    expect(res1.headers.get("RateLimit-Reset")).toBe("60");
    expect(await res1.json()).toEqual({
      limit: 3,
      used: 1,
      remaining: 2,
      resetTime: currentTime + 60_000,
    });

    currentTime += 15_000;
    const res2 = await app.request("/test", {
      headers: { "x-user-id": "user-1" },
    });
    expect(res2.status).toBe(200);
    expect(res2.headers.get("RateLimit-Limit")).toBe("3");
    expect(res2.headers.get("RateLimit-Remaining")).toBe("1");
    expect(res2.headers.get("RateLimit-Reset")).toBe("45");

    const res3 = await app.request("/test", {
      headers: { "x-user-id": "user-1" },
    });
    expect(res3.status).toBe(200);
    expect(res3.headers.get("RateLimit-Remaining")).toBe("0");
  });

  test("returns 429 JSON with Retry-After and skips downstream handler when limit is exceeded", async () => {
    let currentTime = 1_700_000_000_000;
    let handlerCalls = 0;
    const app = new Hono();

    app.use(
      "*",
      rateLimiter({
        windowMs: 30_000,
        limit: 2,
        keyGenerator: () => "user-1",
        message: "Too many requests",
        now: () => currentTime,
      }),
    );

    app.get("/test", (c) => {
      handlerCalls += 1;
      return c.json({ ok: true });
    });

    expect((await app.request("/test")).status).toBe(200);
    expect((await app.request("/test")).status).toBe(200);

    currentTime += 5_000;
    const blocked = await app.request("/test");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("RateLimit-Limit")).toBe("2");
    expect(blocked.headers.get("RateLimit-Remaining")).toBe("0");
    expect(blocked.headers.get("RateLimit-Reset")).toBe("25");
    expect(blocked.headers.get("Retry-After")).toBe("25");
    expect(await blocked.json()).toEqual({
      code: "RATE_LIMIT_EXCEEDED",
      error: "Too many requests",
    });
    expect(handlerCalls).toBe(2);
  });

  test("supports custom handler when rate limit is exceeded", async () => {
    type Env = { Variables: { rateLimit: RateLimitInfo } };
    const app = new Hono<Env>();

    app.use(
      "*",
      rateLimiter<Env>({
        windowMs: 60_000,
        limit: 1,
        keyGenerator: () => "chat-user",
        handler: (c) =>
          c.json(
            {
              code: "RATE_LIMIT_EXCEEDED",
              error: "Chat rate limit exceeded",
              limit: c.get("rateLimit").limit,
            },
            429,
          ),
      }),
    );

    app.post("/chat", (c) => c.json({ ok: true }));

    expect((await app.request("/chat", { method: "POST" })).status).toBe(200);

    const limited = await app.request("/chat", { method: "POST" });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("RateLimit-Remaining")).toBe("0");
    expect(await limited.json()).toEqual({
      code: "RATE_LIMIT_EXCEEDED",
      error: "Chat rate limit exceeded",
      limit: 1,
    });
  });

  test("isolates rate limit buckets by key and resets cleanly after window expires", async () => {
    let currentTime = 1_700_000_000_000;
    const app = new Hono();

    app.use(
      "*",
      rateLimiter({
        windowMs: 10_000,
        limit: 1,
        keyGenerator: (c) => c.req.header("x-key") ?? "default",
        now: () => currentTime,
      }),
    );

    app.get("/test", (c) => c.json({ ok: true }));

    expect(
      (await app.request("/test", { headers: { "x-key": "a" } })).status,
    ).toBe(200);
    expect(
      (await app.request("/test", { headers: { "x-key": "a" } })).status,
    ).toBe(429);

    // Different key has its own bucket
    expect(
      (await app.request("/test", { headers: { "x-key": "b" } })).status,
    ).toBe(200);

    // Advance past fixed window
    currentTime += 10_000;
    const afterReset = await app.request("/test", {
      headers: { "x-key": "a" },
    });
    expect(afterReset.status).toBe(200);
    expect(afterReset.headers.get("RateLimit-Remaining")).toBe("0");
    expect(afterReset.headers.get("RateLimit-Reset")).toBe("10");
  });

  test("bounds in-memory map by sweeping expired entries and evicting oldest keys", async () => {
    let currentTime = 1_700_000_000_000;
    const app = new Hono();

    app.use(
      "*",
      rateLimiter({
        windowMs: 60_000,
        limit: 1,
        maxEntries: 2,
        keyGenerator: (c) => c.req.header("x-key") ?? "default",
        now: () => currentTime,
      }),
    );

    app.get("/test", (c) => c.json({ ok: true }));

    // Fill capacity with k1 and k2
    expect(
      (await app.request("/test", { headers: { "x-key": "k1" } })).status,
    ).toBe(200);
    currentTime += 1_000;
    expect(
      (await app.request("/test", { headers: { "x-key": "k2" } })).status,
    ).toBe(200);

    // Inserting k3 evicts oldest active entry (k1) while keeping k2
    currentTime += 1_000;
    expect(
      (await app.request("/test", { headers: { "x-key": "k3" } })).status,
    ).toBe(200);

    // k2 is still tracked and rate limited
    expect(
      (await app.request("/test", { headers: { "x-key": "k2" } })).status,
    ).toBe(429);

    // k1 was evicted so it gets a fresh bucket (which evicts k2)
    expect(
      (await app.request("/test", { headers: { "x-key": "k1" } })).status,
    ).toBe(200);
  });

  test("applies RateLimit headers to standalone Response objects returned by handlers", async () => {
    const app = new Hono();

    app.use(
      "*",
      rateLimiter({
        windowMs: 60_000,
        limit: 5,
        keyGenerator: () => "stream-user",
      }),
    );

    app.get("/stream", () => {
      return new Response("hello stream", {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    });

    const res = await app.request("/stream");
    expect(res.status).toBe(200);
    expect(res.headers.get("RateLimit-Limit")).toBe("5");
    expect(res.headers.get("RateLimit-Remaining")).toBe("4");
    expect(await res.text()).toBe("hello stream");
  });

  test("supports dynamic async limit and keyGenerator functions", async () => {
    const app = new Hono();

    app.use(
      "*",
      rateLimiter({
        windowMs: 60_000,
        limit: async (c) => (c.req.header("x-tier") === "pro" ? 2 : 1),
        keyGenerator: async (c) => c.req.header("x-user") ?? "anon",
      }),
    );

    app.get("/test", (c) => c.json({ ok: true }));

    expect(
      (
        await app.request("/test", {
          headers: { "x-user": "pro-1", "x-tier": "pro" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("/test", {
          headers: { "x-user": "pro-1", "x-tier": "pro" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("/test", {
          headers: { "x-user": "pro-1", "x-tier": "pro" },
        })
      ).status,
    ).toBe(429);
  });

  test("rejects invalid windowMs or maxEntries configuration", () => {
    expect(() =>
      rateLimiter({
        windowMs: 0,
        limit: 10,
        keyGenerator: () => "k",
      }),
    ).toThrow(RangeError);

    expect(() =>
      rateLimiter({
        windowMs: 60_000,
        limit: 10,
        maxEntries: 0,
        keyGenerator: () => "k",
      }),
    ).toThrow(RangeError);
  });
});
