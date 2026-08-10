import { beforeEach, describe, expect, test } from "bun:test";
import { createCallerFactory } from "../../trpc/init";
import { inboxAccountsRouter } from "../../trpc/routers/inbox-accounts";
import { createTestContext } from "../helpers/test-context";
import { mocks } from "../setup";

const ACCOUNT_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";

const createCaller = createCallerFactory(inboxAccountsRouter);

describe("tRPC: inboxAccounts.get", () => {
  beforeEach(() => {
    mocks.getInboxAccounts.mockReset();
    mocks.getInboxAccounts.mockImplementation(() => Promise.resolve([]));
  });

  test("returns inbox accounts for the team", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.get();

    expect(result).toEqual([]);
    expect(mocks.getInboxAccounts).toHaveBeenCalledWith(
      expect.anything(),
      "test-team-id",
    );
  });

  test("propagates when getInboxAccounts fails", async () => {
    mocks.getInboxAccounts.mockImplementation(() =>
      Promise.reject(new Error("database unavailable")),
    );

    const caller = createCaller(createTestContext());

    await expect(caller.get()).rejects.toThrow("database unavailable");
  });
});

describe("tRPC: inboxAccounts.delete", () => {
  beforeEach(() => {
    mocks.deleteInboxAccount.mockReset();
    mocks.deleteInboxAccount.mockImplementation(() =>
      Promise.resolve({ id: ACCOUNT_ID, scheduleId: null }),
    );
  });

  test("returns the deleted row id", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.delete({ id: ACCOUNT_ID });

    expect(result).toEqual({ id: ACCOUNT_ID, scheduleId: null });
    expect(mocks.deleteInboxAccount).toHaveBeenCalledWith(expect.anything(), {
      id: ACCOUNT_ID,
      teamId: "test-team-id",
    });
  });

  test("returns null when nothing was deleted", async () => {
    mocks.deleteInboxAccount.mockImplementation(() => Promise.resolve(null));

    const caller = createCaller(createTestContext());
    expect(await caller.delete({ id: ACCOUNT_ID })).toBeNull();
  });
});

describe("tRPC: inboxAccounts.sync", () => {
  beforeEach(() => {
    mocks.getInboxAccountById.mockReset();
    mocks.getInboxAccountById.mockImplementation(() =>
      Promise.resolve({ id: ACCOUNT_ID }),
    );
    mocks.triggerTask.mockReset();
    mocks.triggerTask.mockImplementation(() =>
      Promise.resolve({ id: "evt_sync_test" }),
    );
  });

  test("binds the validated inbox account to the caller's team", async () => {
    const caller = createCaller(createTestContext());

    const result = await caller.sync({ id: ACCOUNT_ID });
    expect(result.id).toBe("evt_sync_test");
    expect(mocks.getInboxAccountById).toHaveBeenCalledWith(expect.anything(), {
      id: ACCOUNT_ID,
      teamId: "test-team-id",
    });
    expect(mocks.triggerTask).toHaveBeenCalledWith("sync-inbox-account", {
      id: ACCOUNT_ID,
      teamId: "test-team-id",
      manualSync: false,
    });
  });

  test("rejects a foreign inbox account before enqueueing", async () => {
    mocks.getInboxAccountById.mockImplementation(() => Promise.resolve(null));
    const caller = createCaller(createTestContext());

    await expect(caller.sync({ id: ACCOUNT_ID })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mocks.triggerTask).not.toHaveBeenCalled();
  });
});
