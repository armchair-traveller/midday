import { beforeEach, describe, expect, test } from "bun:test";
import { getUserInvites } from "@midday/db/queries";
import { verifyFileKey } from "@midday/encryption";
import { createCallerFactory } from "../../trpc/init";
import { userRouter } from "../../trpc/routers/user";
import { createTestContext } from "../helpers/test-context";
import { asMock, mocks } from "../setup";

if (!process.env.FILE_KEY_SECRET) {
  process.env.FILE_KEY_SECRET = "test-file-key-secret-for-trpc-user-tests";
}

const createCaller = createCallerFactory(userRouter);

describe("tRPC: user.me", () => {
  beforeEach(() => {
    mocks.getUserById.mockReset();
    mocks.getUserById.mockImplementation(() =>
      Promise.resolve({
        id: "test-user-id",
        email: "test@example.com",
        fullName: "Test User",
        teamId: "test-team-id",
        avatarUrl: null,
        locale: null,
        timeFormat: null,
        dateFormat: null,
        weekStartsOnMonday: null,
        timezone: null,
        timezoneAutoSync: null,
        team: null,
      }),
    );
    mocks.getTeamById.mockReset();
    mocks.getTeamById.mockImplementation((_db, teamId) =>
      Promise.resolve({
        id: teamId,
        name: "Test Team",
        logoUrl: null,
        email: null,
        plan: "trial",
        subscriptionStatus: null,
        inboxId: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        countryCode: "US",
        canceledAt: null,
        baseCurrency: "USD",
      }),
    );
  });

  test("returns current user with team context", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.me();

    expect(result).toMatchObject({
      id: "test-user-id",
      email: "test@example.com",
      fullName: "Test User",
      teamId: "test-team-id",
    });
    expect(result?.fileKey).toBeTruthy();
  });

  test("loads user by session id", async () => {
    const caller = createCaller(createTestContext());
    await caller.me();

    expect(mocks.getUserById).toHaveBeenCalledWith(
      expect.anything(),
      "test-user-id",
    );
  });

  test("uses the primary-authorized team when replica user metadata lags", async () => {
    const liveTeamId = "live-team-id";
    const staleTeamId = "stale-team-id";
    const primaryFindFirst = () =>
      Promise.resolve({
        id: "test-user-id",
        teamId: liveTeamId,
        email: "test@example.com",
        usersOnTeams: [
          { id: "membership-1", teamId: liveTeamId, role: "owner" },
        ],
      });
    const primaryDb = {
      query: { users: { findFirst: primaryFindFirst } },
    };
    const replicaDb = {
      query: {
        users: {
          findFirst: () =>
            Promise.resolve({
              id: "test-user-id",
              teamId: staleTeamId,
              email: "test@example.com",
              usersOnTeams: [
                { id: "membership-2", teamId: staleTeamId, role: "owner" },
              ],
            }),
        },
      },
      usePrimaryOnly: () => primaryDb,
    };

    mocks.getUserById.mockImplementation((database) =>
      Promise.resolve({
        id: "test-user-id",
        email: "test@example.com",
        fullName: "Test User",
        teamId: database === primaryDb ? staleTeamId : "replica-team-id",
        avatarUrl: null,
        locale: null,
        timeFormat: null,
        dateFormat: null,
        weekStartsOnMonday: null,
        timezone: null,
        timezoneAutoSync: null,
        team: {
          id: staleTeamId,
          name: "Stale Team",
        },
      }),
    );
    mocks.getTeamById.mockImplementation((database, teamId) =>
      Promise.resolve({
        id: teamId,
        name: database === primaryDb ? "Live Team" : "Replica Team",
        logoUrl: null,
        email: null,
        plan: "pro",
        subscriptionStatus: "active",
        inboxId: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        countryCode: "SE",
        canceledAt: null,
        baseCurrency: "SEK",
      }),
    );

    const caller = createCaller({
      ...createTestContext(),
      db: replicaDb,
    });
    const result = await caller.me();

    expect(mocks.getUserById).toHaveBeenCalledWith(primaryDb, "test-user-id");
    expect(mocks.getTeamById).toHaveBeenCalledWith(primaryDb, liveTeamId);
    expect(result).toMatchObject({
      teamId: liveTeamId,
      team: {
        id: liveTeamId,
        name: "Live Team",
        baseCurrency: "SEK",
      },
    });
    expect(await verifyFileKey(result!.fileKey!)).toEqual({
      teamId: liveTeamId,
      userId: "test-user-id",
    });
  });

  test("returns undefined when user is not found", async () => {
    mocks.getUserById.mockImplementation(() => Promise.resolve(null));

    const caller = createCaller(createTestContext());
    const result = await caller.me();

    expect(result).toBeUndefined();
  });
});

describe("tRPC: user.update", () => {
  beforeEach(() => {
    mocks.updateUser.mockReset();
    mocks.updateUser.mockImplementation(() =>
      Promise.resolve({
        id: "test-user-id",
        fullName: "New Name",
      }),
    );
  });

  test("updates full name", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.update({ fullName: "New Name" });

    expect(result).toMatchObject({
      id: "test-user-id",
      fullName: "New Name",
    });
  });

  test("passes session user id to DB query", async () => {
    const caller = createCaller(createTestContext());
    await caller.update({ fullName: "New Name" });

    expect(mocks.updateUser).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: "test-user-id",
        fullName: "New Name",
      }),
    );
  });

  test("rejects full name shorter than minimum length", async () => {
    const caller = createCaller(createTestContext());

    await expect(caller.update({ fullName: "N" })).rejects.toThrow();
  });
});

describe("tRPC: user.invites", () => {
  beforeEach(() => {
    asMock(getUserInvites).mockReset();
    asMock(getUserInvites).mockImplementation(() => Promise.resolve([]));
  });

  test("returns invite list", async () => {
    asMock(getUserInvites).mockImplementation(() =>
      Promise.resolve([
        {
          id: "invite-1",
          email: "invitee@example.com",
          status: "pending",
        },
      ]),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.invites();

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: "invite-1" });
  });

  test("queries invites with session email", async () => {
    asMock(getUserInvites).mockImplementation(() => Promise.resolve([]));

    const caller = createCaller(createTestContext());
    await caller.invites();

    expect(getUserInvites).toHaveBeenCalledWith(
      expect.anything(),
      "test@example.com",
    );
  });

  test("returns empty list when session email is missing", async () => {
    const base = createTestContext();
    const caller = createCaller({
      ...base,
      session: {
        user: {
          id: "test-user-id",
        },
      },
    });

    const result = await caller.invites();

    expect(result).toEqual([]);
    expect(getUserInvites).not.toHaveBeenCalled();
  });
});

const SWITCH_TEAM_ID = "f47ac10b-58cc-4372-a567-0e02b2c3d479";

describe("tRPC: user.switchTeam", () => {
  beforeEach(() => {
    mocks.switchUserTeam.mockReset();
    mocks.switchUserTeam.mockImplementation(() =>
      Promise.resolve({
        id: "test-user-id",
        teamId: SWITCH_TEAM_ID,
        previousTeamId: "test-team-id",
      }),
    );
  });

  test("switches active team and calls switchUserTeam", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.switchTeam({ teamId: SWITCH_TEAM_ID });

    expect(result).toMatchObject({
      teamId: SWITCH_TEAM_ID,
      previousTeamId: "test-team-id",
    });
    expect(mocks.switchUserTeam).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: "test-user-id",
        teamId: SWITCH_TEAM_ID,
      }),
    );
  });
});

describe("tRPC: user.delete", () => {
  beforeEach(() => {
    mocks.deleteUser.mockReset();
    mocks.deleteUser.mockImplementation(() =>
      Promise.resolve({ id: "test-user-id" }),
    );
    mocks.supabaseAdminDeleteUser.mockReset();
    mocks.supabaseAdminDeleteUser.mockImplementation(() =>
      Promise.resolve({ data: {}, error: null }),
    );
    mocks.resendContactsRemove.mockReset();
    mocks.resendContactsRemove.mockImplementation(() =>
      Promise.resolve({ data: {}, error: null }),
    );
  });

  test("deletes user and calls deleteUser", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.delete();

    expect(result).toMatchObject({ id: "test-user-id" });
    expect(mocks.deleteUser).toHaveBeenCalledWith(
      expect.anything(),
      "test-user-id",
    );
    expect(mocks.supabaseAdminDeleteUser).toHaveBeenCalledWith("test-user-id");
    expect(mocks.resendContactsRemove).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "test@example.com",
        audienceId: process.env.RESEND_AUDIENCE_ID,
      }),
    );
  });
});
