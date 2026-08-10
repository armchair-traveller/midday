import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { Context } from "@api/rest/types";
import { Hono } from "hono";

type MockFn = ReturnType<typeof mock<(...args: any[]) => any>>;

const replicaDb = { name: "replica" };
const primaryDb = { name: "primary" };
const replicationCacheGetMock = mock(() =>
  Promise.resolve(undefined),
) as MockFn;
const replicationCacheSetMock = mock(() => Promise.resolve()) as MockFn;
const getUserByIdMock = mock(() => Promise.resolve(null)) as MockFn;
const getTeamByIdMock = mock(() => Promise.resolve(null)) as MockFn;
const dbClient = await import("@midday/db/client");
const dbQueries = await import("@midday/db/queries");

mock.module("@midday/cache/replication-cache", () => ({
  replicationCache: {
    get: replicationCacheGetMock,
    set: replicationCacheSetMock,
  },
}));

mock.module("@midday/db/client", () => ({
  ...dbClient,
  getPrimaryDb: () => primaryDb,
}));

mock.module("@midday/db/queries", () => ({
  ...dbQueries,
  getTeamById: getTeamByIdMock,
  getUserById: getUserByIdMock,
  updateUser: mock(() => Promise.resolve(null)),
}));

mock.module("@midday/encryption", () => ({
  generateFileKey: mock(() => Promise.resolve("primary-file-key")),
}));

const { withPrimaryReadAfterWrite } = await import(
  "../../rest/middleware/primary-read-after-write"
);
const { usersRouter } = await import("../../rest/routers/users");

function createApp() {
  const app = new Hono<Context>();
  app.use("*", async (c, next) => {
    c.set("db", replicaDb as never);
    c.set("session", {
      user: { id: "user-without-active-team" },
    });
    await next();
  });
  app.use("*", withPrimaryReadAfterWrite);
  app.get("/", (c) =>
    c.json({
      teamId: c.get("teamId"),
      usesPrimary: c.get("db") === (primaryDb as never),
    }),
  );
  return app;
}

describe("REST primary read routing", () => {
  beforeEach(() => {
    replicationCacheGetMock.mockClear();
    replicationCacheSetMock.mockClear();
    getUserByIdMock.mockReset();
    getTeamByIdMock.mockReset();
  });

  test("keeps a live teamless authorization context teamless", async () => {
    const response = await createApp().request("/");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      teamId: null,
      usesPrimary: true,
    });
    expect(replicationCacheGetMock).not.toHaveBeenCalled();
    expect(replicationCacheSetMock).not.toHaveBeenCalled();
  });

  test("reads /users/me metadata from the primary authorization domain", async () => {
    const userId = "81000000-0000-4000-8000-000000000010";
    const teamId = "81000000-0000-4000-8000-000000000011";
    getUserByIdMock.mockResolvedValue({
      id: userId,
      fullName: "Primary User",
      email: "primary@example.com",
      avatarUrl: null,
      locale: null,
      weekStartsOnMonday: null,
      timezone: null,
      timezoneAutoSync: null,
      timeFormat: null,
      dateFormat: null,
    });
    getTeamByIdMock.mockResolvedValue({
      id: teamId,
      name: "Primary Team",
      logoUrl: null,
      plan: "trial",
    });

    const app = new Hono<Context>();
    app.use("*", async (c, next) => {
      c.set("db", replicaDb as never);
      c.set("session", { user: { id: userId } });
      c.set("teamId", teamId);
      c.set("scopes", ["users.read"]);
      await next();
    });
    app.route("/users", usersRouter);

    const response = await app.request("/users/me");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: userId,
      fullName: "Primary User",
      fileKey: "primary-file-key",
      team: { id: teamId, name: "Primary Team" },
    });
    expect(getUserByIdMock).toHaveBeenCalledWith(primaryDb, userId);
    expect(getTeamByIdMock).toHaveBeenCalledWith(primaryDb, teamId);
    expect(getUserByIdMock).not.toHaveBeenCalledWith(replicaDb, userId);
    expect(getTeamByIdMock).not.toHaveBeenCalledWith(replicaDb, teamId);
  });
});
