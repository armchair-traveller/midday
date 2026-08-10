import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { Context } from "@api/rest/types";
import { Hono } from "hono";

type MockFn = ReturnType<typeof mock<(...args: any[]) => any>>;

const primaryDb = { name: "primary" };
const staleApiKey = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "Deleted key",
  userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  teamId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  createdAt: "2026-01-01T00:00:00.000Z",
  scopes: ["apis.all"],
};

const verifyAccessTokenMock = mock(() => Promise.resolve(null)) as MockFn;
const getApiKeyByTokenMock = mock(() => Promise.resolve(null)) as MockFn;
const getUserByIdMock = mock(() => Promise.resolve(null)) as MockFn;
const updateApiKeyLastUsedAtMock = mock(() => Promise.resolve()) as MockFn;
const validateAccessTokenMock = mock(() => Promise.resolve(null)) as MockFn;
const apiKeyCacheGetMock = mock(() => Promise.resolve(staleApiKey)) as MockFn;
const apiKeyCacheSetMock = mock(() => Promise.resolve()) as MockFn;
const apiKeyCacheDeleteMock = mock(() =>
  Promise.reject(new Error("cache unavailable")),
) as MockFn;
const userCacheGetMock = mock(() => Promise.resolve(null)) as MockFn;
const userCacheSetMock = mock(() => Promise.resolve()) as MockFn;
const getActiveTeamRoleMock = mock(() => Promise.resolve("owner")) as MockFn;

mock.module("@api/utils/auth", () => ({
  verifyAccessToken: verifyAccessTokenMock,
}));

mock.module("@api/rest/utils/team-authorization", () => ({
  getActiveTeamRole: getActiveTeamRoleMock,
}));

mock.module("@midday/cache/api-key-cache", () => ({
  apiKeyCache: {
    get: apiKeyCacheGetMock,
    set: apiKeyCacheSetMock,
    delete: apiKeyCacheDeleteMock,
  },
}));

mock.module("@midday/cache/user-cache", () => ({
  userCache: {
    get: userCacheGetMock,
    set: userCacheSetMock,
  },
}));

mock.module("@midday/db/client", () => ({
  getPrimaryDb: () => primaryDb,
}));

mock.module("@midday/db/queries", () => ({
  getApiKeyByToken: getApiKeyByTokenMock,
  getUserById: getUserByIdMock,
  updateApiKeyLastUsedAt: updateApiKeyLastUsedAtMock,
  validateAccessToken: validateAccessTokenMock,
}));

mock.module("@midday/encryption", () => ({
  hash: () => "hashed-api-key",
}));

const { withAuth } = await import("../../rest/middleware/auth");

function createApp() {
  const app = new Hono<Context>();
  app.use("*", async (c, next) => {
    c.set("db", primaryDb as never);
    await next();
  });
  app.use("*", withAuth);
  app.get("/", (c) => c.json({ authType: c.get("authType") }));
  return app;
}

describe("API-key revocation", () => {
  beforeEach(() => {
    verifyAccessTokenMock.mockClear();
    getApiKeyByTokenMock.mockClear();
    getUserByIdMock.mockClear();
    updateApiKeyLastUsedAtMock.mockClear();
    validateAccessTokenMock.mockClear();
    apiKeyCacheGetMock.mockClear();
    apiKeyCacheSetMock.mockClear();
    apiKeyCacheDeleteMock.mockClear();
    userCacheGetMock.mockClear();
    userCacheSetMock.mockClear();
    getActiveTeamRoleMock.mockClear();
  });

  test("denies a deleted key even when a stale cache entry survives", async () => {
    const token = `mid_${"a".repeat(64)}`;
    const response = await createApp().request("/", {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(401);
    expect(await response.text()).toContain("Invalid API key");
    expect(getApiKeyByTokenMock).toHaveBeenCalledWith(
      primaryDb,
      "hashed-api-key",
    );
    expect(apiKeyCacheGetMock).not.toHaveBeenCalled();
    expect(apiKeyCacheDeleteMock).toHaveBeenCalledWith("hashed-api-key");
    expect(getUserByIdMock).not.toHaveBeenCalled();
    expect(getActiveTeamRoleMock).not.toHaveBeenCalled();
  });
});
