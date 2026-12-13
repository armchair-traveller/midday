import { describe, expect, it } from "bun:test";
import type { ApiKey } from "@midday/db/queries";
import { apiKeyCache } from "./api-key-cache";
import { MemoryTtlCache } from "./memory-cache";
import { replicationCache } from "./replication-cache";
import { teamCache } from "./team-cache";
import { teamPermissionsCache } from "./team-permissions-cache";
import { userCache } from "./user-cache";

describe("MemoryTtlCache", () => {
  it("stores, retrieves, and deletes values", async () => {
    const cache = new MemoryTtlCache("test", { defaultTTLSeconds: 60 });

    await cache.set("k1", { ok: true });
    expect(await cache.get<{ ok: boolean }>("k1")).toEqual({ ok: true });

    await cache.delete("k1");
    expect(await cache.get("k1")).toBeUndefined();
  });

  it("evicts entries after TTL expiry", async () => {
    let clock = 1_000_000;
    const cache = new MemoryTtlCache("ttl", {
      defaultTTLSeconds: 10,
      now: () => clock,
    });

    await cache.set("short", "value");
    expect(await cache.get<string>("short")).toBe("value");

    clock += 9_999;
    expect(await cache.get<string>("short")).toBe("value");

    clock += 1;
    expect(await cache.get<string>("short")).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("supports per-entry TTL override and drops non-positive TTLs", async () => {
    let clock = 1_000_000;
    const cache = new MemoryTtlCache("override", {
      defaultTTLSeconds: 60,
      now: () => clock,
    });

    await cache.set("fast", "v1", 2);
    clock += 2_000;
    expect(await cache.get<string>("fast")).toBeUndefined();

    await cache.set("zero", "v2", 0);
    expect(await cache.get<string>("zero")).toBeUndefined();
  });

  it("enforces maxSize with LRU eviction and expired-entry pruning", async () => {
    let clock = 1_000_000;
    const cache = new MemoryTtlCache("bounded", {
      defaultTTLSeconds: 60,
      maxSize: 3,
      now: () => clock,
    });

    await cache.set("a", 1);
    await cache.set("b", 2);
    await cache.set("c", 3);

    // Touch "a" so "b" becomes least recently used
    expect(await cache.get<number>("a")).toBe(1);

    await cache.set("d", 4);
    expect(cache.size).toBe(3);
    expect(await cache.get<number>("b")).toBeUndefined();
    expect(await cache.get<number>("a")).toBe(1);
    expect(await cache.get<number>("c")).toBe(3);
    expect(await cache.get<number>("d")).toBe(4);

    // When entries expire, adding a new one prunes expired keys first
    await cache.set("e", 5, 1);
    clock += 2_000;
    await cache.set("f", 6);
    expect(await cache.get<number>("e")).toBeUndefined();
    expect(await cache.get<number>("f")).toBe(6);
  });

  it("supports getOrSet without recomputing on cache hit", async () => {
    const cache = new MemoryTtlCache("getOrSet", { defaultTTLSeconds: 60 });
    let calls = 0;

    const first = await cache.getOrSet("item", 30, async () => {
      calls++;
      return "computed";
    });
    const second = await cache.getOrSet("item", 30, async () => {
      calls++;
      return "recomputed";
    });

    expect(first).toBe("computed");
    expect(second).toBe("computed");
    expect(calls).toBe(1);
  });
});

describe("teamCache / teamPermissionsCache / userCache", () => {
  it("invalidates both team access and team permissions for a user", async () => {
    const userId = "user-123";
    const teamId = "team-456";

    await teamCache.set(`user:${userId}:team:${teamId}`, true);
    await teamPermissionsCache.set(`user:${userId}:team`, teamId);

    expect(await teamCache.get(`user:${userId}:team:${teamId}`)).toBe(true);
    expect(await teamPermissionsCache.get(`user:${userId}:team`)).toBe(teamId);

    await teamCache.invalidateForUser(userId, teamId);

    expect(
      await teamCache.get(`user:${userId}:team:${teamId}`),
    ).toBeUndefined();
    expect(
      await teamPermissionsCache.get(`user:${userId}:team`),
    ).toBeUndefined();
  });

  it("caches and deletes user entries", async () => {
    await userCache.set("u1", { id: "u1", email: "owner@example.com" });
    expect(await userCache.get<{ id: string; email: string }>("u1")).toEqual({
      id: "u1",
      email: "owner@example.com",
    });

    await userCache.delete("u1");
    expect(await userCache.get("u1")).toBeUndefined();
  });
});

describe("fail-closed no-op caches", () => {
  it("apiKeyCache never retains API keys (fail-closed revocation)", async () => {
    const fakeKey = { id: "key-1" } as unknown as ApiKey;

    await apiKeyCache.set("hash-1", fakeKey);
    expect(await apiKeyCache.get("hash-1")).toBeUndefined();
    await expect(apiKeyCache.delete("hash-1")).resolves.toBeUndefined();
  });

  it("replicationCache is an explicit no-op", async () => {
    await replicationCache.set("team-1");
    expect(await replicationCache.get("team-1")).toBeUndefined();
    await expect(replicationCache.delete("team-1")).resolves.toBeUndefined();
  });
});
