import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createCallerFactory,
  createTRPCRouter,
  ownerProcedure,
  protectedProcedure,
} from "../../trpc/init";
import { createTestContext } from "../helpers/test-context";
import { mockDb } from "../setup";

const handler = mock(() => "called");
const createCaller = createCallerFactory(
  createTRPCRouter({
    memberOperation: protectedProcedure.query(({ ctx }) => ({
      result: handler(),
      teamId: ctx.teamId,
      teamRole: ctx.teamRole,
    })),
    ownerOperation: ownerProcedure.query(({ ctx }) => ({
      result: handler(),
      teamId: ctx.teamId,
      teamRole: ctx.teamRole,
    })),
  }),
);

function setLiveMembership(role: "owner" | "member" | null) {
  mockDb.query.users.findFirst.mockImplementation(() =>
    Promise.resolve({
      id: "test-user-id",
      teamId: "test-team-id",
      email: "test@example.com",
      usersOnTeams: role
        ? [
            {
              id: "membership-1",
              teamId: "test-team-id",
              role,
            },
          ]
        : [],
    }),
  );
}

describe("tRPC live team authorization", () => {
  beforeEach(() => {
    handler.mockClear();
    mockDb.query.users.findFirst.mockReset();
    setLiveMembership("owner");
  });

  afterEach(() => {
    mockDb.query.users.findFirst.mockReset();
    setLiveMembership("owner");
  });

  test("allows an owner through owner procedures", async () => {
    const result = await createCaller(createTestContext()).ownerOperation();

    expect(result).toEqual({
      result: "called",
      teamId: "test-team-id",
      teamRole: "owner",
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("allows a member through protected procedures but denies owner procedures", async () => {
    setLiveMembership("member");
    const caller = createCaller(createTestContext());

    await expect(caller.memberOperation()).resolves.toMatchObject({
      teamRole: "member",
    });
    await expect(caller.ownerOperation()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "Team owner access required",
    });
  });

  test("denies a revoked membership before the procedure runs", async () => {
    setLiveMembership(null);
    const caller = createCaller(createTestContext());

    await expect(caller.memberOperation()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(handler).not.toHaveBeenCalled();
  });

  test("uses primary membership even when a replica still reports owner access", async () => {
    const replicaFindFirst = mock(() =>
      Promise.resolve({
        id: "test-user-id",
        teamId: "test-team-id",
        email: "test@example.com",
        usersOnTeams: [
          {
            id: "membership-1",
            teamId: "test-team-id",
            role: "owner",
          },
        ],
      }),
    );
    const primaryFindFirst = mock(() =>
      Promise.resolve({
        id: "test-user-id",
        teamId: "test-team-id",
        email: "test@example.com",
        usersOnTeams: [],
      }),
    );
    const primary = { query: { users: { findFirst: primaryFindFirst } } };
    const database = {
      query: { users: { findFirst: replicaFindFirst } },
      usePrimaryOnly: () => primary,
    };
    const context = { ...createTestContext(), db: database };

    await expect(createCaller(context).ownerOperation()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(primaryFindFirst).toHaveBeenCalledTimes(1);
    expect(replicaFindFirst).not.toHaveBeenCalled();
  });
});
