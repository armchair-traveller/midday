import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { Hono } from "hono";
import { SignJWT } from "jose";
import { createWithAuth, type WithAuthDeps } from "../rest/middleware/auth";
import type { Context } from "../rest/types";
import { extractSession, verifyAccessToken } from "../utils/auth";

const TEST_JWT_SECRET = "test-owner-auth-jwt-secret-32-bytes-minimum";

async function signTestJwt(payload: Record<string, unknown>): Promise<string> {
  const secret = new TextEncoder().encode(TEST_JWT_SECRET);
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(secret);
}

describe("Owner Auth: extractSession & verifyAccessToken", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of [
      "ALLOWED_OWNER_EMAILS",
      "OWNER_EMAIL",
      "SUPABASE_JWT_SECRET",
      "SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_URL",
    ]) {
      savedEnv[key] = process.env[key];
    }

    process.env.SUPABASE_JWT_SECRET = TEST_JWT_SECRET;
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.ALLOWED_OWNER_EMAILS;
    delete process.env.OWNER_EMAIL;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  test("fails closed when ALLOWED_OWNER_EMAILS and OWNER_EMAIL are unset", async () => {
    const token = await signTestJwt({
      sub: "user-1",
      email: "owner@example.com",
    });

    expect(
      extractSession({ sub: "user-1", email: "owner@example.com" }),
    ).toBeNull();
    expect(await verifyAccessToken(token)).toBeNull();
  });

  test("rejects spoofed user_metadata.email when top-level email differs", async () => {
    process.env.ALLOWED_OWNER_EMAILS = "owner@example.com";

    const spoofedToken = await signTestJwt({
      sub: "attacker-1",
      email: "attacker@evil.com",
      user_metadata: {
        email: "owner@example.com",
        full_name: "Spoofed Owner",
      },
    });

    expect(await verifyAccessToken(spoofedToken)).toBeNull();
  });

  test("rejects spoofed user_metadata.email when top-level email is absent", async () => {
    process.env.OWNER_EMAIL = "owner@example.com";

    const spoofedToken = await signTestJwt({
      sub: "attacker-2",
      user_metadata: {
        email: "owner@example.com",
      },
    });

    expect(await verifyAccessToken(spoofedToken)).toBeNull();
  });

  test("allows matching owner email case-insensitively via ALLOWED_OWNER_EMAILS", async () => {
    process.env.ALLOWED_OWNER_EMAILS = "other@example.com, Owner@Example.COM ";

    const token = await signTestJwt({
      sub: "owner-1",
      email: "OWNER@example.com",
      user_metadata: {
        email: "ignored@example.com",
        full_name: "Workspace Owner",
      },
    });

    const session = await verifyAccessToken(token);
    expect(session).toEqual({
      user: {
        id: "owner-1",
        email: "OWNER@example.com",
        full_name: "Workspace Owner",
      },
    });
  });

  test("allows matching owner email via OWNER_EMAIL fallback", async () => {
    process.env.OWNER_EMAIL = "solo@example.com";

    const token = await signTestJwt({
      sub: "solo-1",
      email: "Solo@Example.com",
    });

    const session = await verifyAccessToken(token);
    expect(session?.user.id).toBe("solo-1");
    expect(session?.user.email).toBe("Solo@Example.com");
  });
});

describe("Owner Auth: REST withAuth middleware", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of [
      "ALLOWED_OWNER_EMAILS",
      "OWNER_EMAIL",
      "SUPABASE_JWT_SECRET",
      "SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_URL",
    ]) {
      savedEnv[key] = process.env[key];
    }

    process.env.SUPABASE_JWT_SECRET = TEST_JWT_SECRET;
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.ALLOWED_OWNER_EMAILS;
    delete process.env.OWNER_EMAIL;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  function buildAuthApp(opts: { userEmail: string; apiKeyUserId?: string }) {
    const app = new Hono<Context>();
    const withAuthMiddleware = createWithAuth({
      getUserById: mock(async () => ({
        id: opts.apiKeyUserId ?? "user-1",
        email: opts.userEmail,
        fullName: "Test User",
        teamId: "team-1",
      })) as any,
      getApiKeyByToken: mock(async () => ({
        id: "key-1",
        userId: opts.apiKeyUserId ?? "user-1",
        teamId: "team-1",
        scopes: ["apis.all"],
      })) as any,
      updateApiKeyLastUsedAt: mock(async () => {}) as any,
    });

    app.use("*", async (c, next) => {
      c.set("db", {} as Context["Variables"]["db"]);
      await next();
    });
    app.use("*", withAuthMiddleware);
    app.get("/protected", (c) =>
      c.json({ ok: true, email: c.get("session")?.user?.email }),
    );

    return app;
  }

  test("returns 403 for Supabase JWT with spoofed user_metadata.email", async () => {
    process.env.ALLOWED_OWNER_EMAILS = "owner@example.com";
    const app = buildAuthApp({ userEmail: "attacker@evil.com" });

    const token = await signTestJwt({
      sub: "user-1",
      email: "attacker@evil.com",
      user_metadata: { email: "owner@example.com" },
    });

    const res = await app.request("/protected", {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(403);
  });

  test("returns 403 for Supabase JWT when owner allowlist is unset", async () => {
    const app = buildAuthApp({ userEmail: "owner@example.com" });

    const token = await signTestJwt({
      sub: "user-1",
      email: "owner@example.com",
    });

    const res = await app.request("/protected", {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(403);
  });

  test("returns 200 for Supabase JWT matching owner email", async () => {
    process.env.ALLOWED_OWNER_EMAILS = "owner@example.com";
    const app = buildAuthApp({ userEmail: "Owner@Example.com" });

    const token = await signTestJwt({
      sub: "user-1",
      email: "Owner@Example.com",
    });

    const res = await app.request("/protected", {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; email: string };
    expect(body).toEqual({ ok: true, email: "Owner@Example.com" });
  });

  test("returns 403 for API key belonging to non-owner user", async () => {
    process.env.ALLOWED_OWNER_EMAILS = "owner@example.com";
    const app = buildAuthApp({
      userEmail: "stranger@evil.com",
      apiKeyUserId: "stranger-unique-id",
    });

    const res = await app.request("/protected", {
      headers: {
        Authorization:
          "Bearer mid_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      },
    });

    expect(res.status).toBe(403);
  });

  test("returns 200 for API key belonging to allowlisted owner", async () => {
    process.env.ALLOWED_OWNER_EMAILS = "owner@example.com";
    const app = buildAuthApp({
      userEmail: "owner@example.com",
      apiKeyUserId: "owner-unique-id",
    });

    const res = await app.request("/protected", {
      headers: {
        Authorization:
          "Bearer mid_fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
      },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; email: string };
    expect(body).toEqual({ ok: true, email: "owner@example.com" });
  });

  test("awaits updateApiKeyLastUsedAt and succeeds even if touching lastUsedAt rejects", async () => {
    process.env.ALLOWED_OWNER_EMAILS = "owner@example.com";
    let touchFinished = false;

    const app = new Hono<Context>();
    const withAuthMiddleware = createWithAuth({
      getUserById: mock(async () => ({
        id: "owner-last-used-id",
        email: "owner@example.com",
        fullName: "Test Owner",
        teamId: "team-1",
      })) as unknown as WithAuthDeps["getUserById"],
      getApiKeyByToken: mock(async () => ({
        id: "key-touch-test",
        userId: "owner-last-used-id",
        teamId: "team-1",
        scopes: ["apis.all"],
      })) as unknown as WithAuthDeps["getApiKeyByToken"],
      updateApiKeyLastUsedAt: mock(async () => {
        await Promise.resolve();
        touchFinished = true;
        throw new Error("Transient DB error");
      }) as unknown as WithAuthDeps["updateApiKeyLastUsedAt"],
    });

    app.use("*", async (c, next) => {
      c.set("db", {} as Context["Variables"]["db"]);
      await next();
    });
    app.use("*", withAuthMiddleware);
    app.get("/protected", (c) => c.json({ ok: true, touchFinished }));

    const res = await app.request("/protected", {
      headers: {
        Authorization:
          "Bearer mid_abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
      },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; touchFinished: boolean };
    expect(body).toEqual({ ok: true, touchFinished: true });
  });
});
