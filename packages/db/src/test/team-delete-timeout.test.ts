import { describe, expect, mock, test } from "bun:test";
import { deleteTeam } from "../queries/teams";

describe("deleteTeam transaction bounds", () => {
  test("a row-lock timeout aborts before the team can be deleted", async () => {
    const lockTimeout = Object.assign(
      new Error("canceling statement due to lock timeout"),
      { code: "55P03" },
    );
    const execute = mock()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(lockTimeout);
    const deleteFromDatabase = mock();
    const transaction = mock(
      async (callback: (tx: unknown) => Promise<unknown>) =>
        callback({
          execute,
          delete: deleteFromDatabase,
        }),
    );
    const database = { transaction };

    await expect(
      deleteTeam(database as never, {
        teamId: "81000000-0000-4000-8000-000000000010",
        userId: "81000000-0000-4000-8000-000000000011",
      }),
    ).rejects.toBe(lockTimeout);

    // The first two statements install the local lock/statement bounds. The
    // third is SELECT ... FOR UPDATE, which fails before any mutation builder
    // can be reached.
    expect(execute).toHaveBeenCalledTimes(3);
    expect(deleteFromDatabase).not.toHaveBeenCalled();
  });
});
