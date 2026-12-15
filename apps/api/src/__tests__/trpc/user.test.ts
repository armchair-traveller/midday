import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getUserInvites } from "@midday/db/queries";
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

  test("returns undefined when user is not found", async () => {
    mocks.getUserById.mockImplementation(() => Promise.resolve(null));

    const caller = createCaller(createTestContext());
    const result = await caller.me();

    expect(result).toBeUndefined();
  });
});

describe("tRPC: user.update", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    savedEnv.ALLOWED_OWNER_EMAILS = process.env.ALLOWED_OWNER_EMAILS;
    savedEnv.OWNER_EMAIL = process.env.OWNER_EMAIL;
    process.env.ALLOWED_OWNER_EMAILS =
      "owner@example.com, backup-owner@example.com";
    delete process.env.OWNER_EMAIL;

    mocks.updateUser.mockReset();
    mocks.updateUser.mockImplementation(() =>
      Promise.resolve({
        id: "test-user-id",
        fullName: "New Name",
      }),
    );
    mocks.supabaseAdminUpdateUserById.mockReset();
    mocks.supabaseAdminUpdateUserById.mockImplementation(() =>
      Promise.resolve({ data: { user: { id: "test-user-id" } }, error: null }),
    );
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

  test("updates full name", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.update({ fullName: "New Name" });

    expect(result).toMatchObject({
      id: "test-user-id",
      fullName: "New Name",
    });
    expect(mocks.supabaseAdminUpdateUserById).not.toHaveBeenCalled();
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

  test("rejects email change to non-allowlisted address with FORBIDDEN", async () => {
    const caller = createCaller(createTestContext());

    await expect(
      caller.update({ email: "not-allowed@example.com" }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining("ALLOWED_OWNER_EMAILS"),
    });

    expect(mocks.supabaseAdminUpdateUserById).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  test("fails closed on email change when owner allowlist is unset", async () => {
    delete process.env.ALLOWED_OWNER_EMAILS;
    delete process.env.OWNER_EMAIL;
    const caller = createCaller(createTestContext());

    await expect(
      caller.update({ email: "owner@example.com" }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    expect(mocks.supabaseAdminUpdateUserById).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  test("syncs allowlisted email to Supabase Auth before updating public.users", async () => {
    const callOrder: string[] = [];
    mocks.supabaseAdminUpdateUserById.mockImplementation(() => {
      callOrder.push("auth");
      return Promise.resolve({
        data: { user: { id: "test-user-id" } },
        error: null,
      });
    });
    mocks.updateUser.mockImplementation(() => {
      callOrder.push("db");
      return Promise.resolve({
        id: "test-user-id",
        email: "backup-owner@example.com",
      });
    });

    const caller = createCaller(createTestContext());
    const result = await caller.update({
      email: "Backup-Owner@Example.COM",
    });

    expect(callOrder).toEqual(["auth", "db"]);
    expect(mocks.supabaseAdminUpdateUserById).toHaveBeenCalledWith(
      "test-user-id",
      {
        email: "backup-owner@example.com",
        email_confirm: true,
      },
    );
    expect(mocks.updateUser).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: "test-user-id",
        email: "backup-owner@example.com",
      }),
    );
    expect(result).toMatchObject({
      id: "test-user-id",
      email: "backup-owner@example.com",
    });
  });

  test("aborts public.users update when Supabase Auth updateUserById returns an error", async () => {
    mocks.supabaseAdminUpdateUserById.mockImplementation(() =>
      Promise.resolve({
        data: { user: null },
        error: { message: "Email already registered", status: 422 },
      }),
    );

    const caller = createCaller(createTestContext());

    await expect(
      caller.update({ email: "backup-owner@example.com" }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Email already registered",
    });

    expect(mocks.updateUser).not.toHaveBeenCalled();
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

  test("throws INTERNAL_SERVER_ERROR when Supabase Auth deleteUser returns an error", async () => {
    mocks.supabaseAdminDeleteUser.mockImplementation(() =>
      Promise.resolve({
        data: { user: null },
        error: { message: "Auth service unavailable", status: 500 },
      }),
    );

    const caller = createCaller(createTestContext());

    await expect(caller.delete()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Auth service unavailable",
    });
    expect(mocks.resendContactsRemove).not.toHaveBeenCalled();
  });

  test("succeeds even if Resend audience removal fails", async () => {
    mocks.resendContactsRemove.mockImplementation(() =>
      Promise.reject(new Error("Resend timeout")),
    );

    const caller = createCaller(createTestContext());
    const result = await caller.delete();

    expect(result).toMatchObject({ id: "test-user-id" });
  });
});
