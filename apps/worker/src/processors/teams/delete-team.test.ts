import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { Job } from "bullmq";
import type { DeleteTeamPayload } from "../../schemas/teams";
import {
  getTeamById,
  boundaryDb as primaryDb,
} from "../../test-utils/worker-boundary-mocks";

const deleteConnection = mock(
  (_input: { id: string; provider: string; accessToken?: string }) =>
    Promise.resolve({}),
);
const getPrimaryDb = mock((db: unknown) => db);

mock.module("@midday/db/client", () => ({
  getPrimaryDb,
}));

mock.module("@midday/trpc", () => ({
  trpc: {
    banking: {
      deleteConnection: {
        mutate: deleteConnection,
      },
    },
  },
}));

const { DeleteTeamProcessor } = await import("./delete-team");
const originalBankingEnabled = process.env.MIDDAY_BANKING_ENABLED;

const payload: DeleteTeamPayload = {
  teamId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
  connections: [
    {
      referenceId: "provider-connection-id",
      provider: "gocardless",
      accessToken: "encrypted-access-token",
    },
  ],
};

function createJob(data: DeleteTeamPayload): Job<DeleteTeamPayload> {
  const job = {
    id: "delete-team-job",
    data,
  } as Job<DeleteTeamPayload>;
  job.updateData = mock(async (nextData: DeleteTeamPayload) => {
    job.data = nextData;
  });
  return job;
}

describe("DeleteTeamProcessor authorization boundary", () => {
  beforeEach(() => {
    process.env.MIDDAY_BANKING_ENABLED = "true";
    getTeamById.mockReset();
    getTeamById.mockImplementation(() => Promise.resolve(null));
    deleteConnection.mockReset();
    deleteConnection.mockImplementation(() => Promise.resolve({}));
  });

  afterAll(() => {
    if (originalBankingEnabled === undefined) {
      delete process.env.MIDDAY_BANKING_ENABLED;
    } else {
      process.env.MIDDAY_BANKING_ENABLED = originalBankingEnabled;
    }
  });

  test("refuses provider cleanup while the team still exists", async () => {
    getTeamById.mockImplementation(() =>
      Promise.resolve({ id: payload.teamId }),
    );

    const processor = new DeleteTeamProcessor();

    await expect(processor.process(createJob(payload))).rejects.toThrow(
      "Team deletion is not committed; cleanup deferred",
    );

    expect(getPrimaryDb).toHaveBeenCalledWith(primaryDb);
    expect(getTeamById).toHaveBeenCalledWith(primaryDb, payload.teamId);
    expect(deleteConnection).not.toHaveBeenCalled();
  });

  test("cleans provider connections only after primary confirms deletion", async () => {
    const processor = new DeleteTeamProcessor();

    const result = await processor.process(createJob(payload));

    expect(getTeamById).toHaveBeenCalledWith(primaryDb, payload.teamId);
    expect(deleteConnection).toHaveBeenCalledWith({
      id: "provider-connection-id",
      provider: "gocardless",
      accessToken: "encrypted-access-token",
    });
    expect(result).toEqual({
      teamId: payload.teamId,
      connectionsDeleted: 1,
    });
  });

  test("attempts queued provider cleanup when banking is disabled", async () => {
    process.env.MIDDAY_BANKING_ENABLED = "false";
    const processor = new DeleteTeamProcessor();

    const result = await processor.process(createJob(payload));

    expect(deleteConnection).toHaveBeenCalledWith({
      id: "provider-connection-id",
      provider: "gocardless",
      accessToken: "encrypted-access-token",
    });
    expect(result).toEqual({
      teamId: payload.teamId,
      connectionsDeleted: 1,
    });
  });

  test("keeps cleanup retryable when the disabled API rejects provider calls", async () => {
    process.env.MIDDAY_BANKING_ENABLED = "false";
    deleteConnection.mockImplementation(() =>
      Promise.reject(new Error("Banking is disabled")),
    );
    const processor = new DeleteTeamProcessor();
    const job = createJob(payload);

    await expect(processor.process(job)).rejects.toThrow(
      "Failed to delete 1 bank connection(s); cleanup will retry",
    );

    expect(deleteConnection).toHaveBeenCalledTimes(1);
    expect(job.updateData).toHaveBeenCalledWith(payload);
    expect(job.data.connections).toEqual(payload.connections);
  });

  test("defers a racing cleanup attempt, then cleans up after the delete commits", async () => {
    getTeamById
      .mockImplementationOnce(() => Promise.resolve({ id: payload.teamId }))
      .mockImplementationOnce(() => Promise.resolve(null));
    const processor = new DeleteTeamProcessor();
    const job = createJob(payload);

    await expect(processor.process(job)).rejects.toThrow(
      "Team deletion is not committed; cleanup deferred",
    );
    expect(deleteConnection).not.toHaveBeenCalled();

    const result = await processor.process(job);

    expect(getTeamById).toHaveBeenCalledTimes(2);
    expect(deleteConnection).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      teamId: payload.teamId,
      connectionsDeleted: 1,
    });
  });

  test("propagates provider failures and retries only the persisted failed work", async () => {
    const successfulConnection = payload.connections[0]!;
    const failedConnection = {
      referenceId: "provider-connection-failure",
      provider: "teller",
      accessToken: null,
    };
    const job = createJob({
      ...payload,
      connections: [successfulConnection, failedConnection],
    });
    deleteConnection.mockImplementation(({ id }: { id: string }) =>
      id === failedConnection.referenceId
        ? Promise.reject(new Error("Provider unavailable"))
        : Promise.resolve({}),
    );
    const processor = new DeleteTeamProcessor();

    await expect(processor.process(job)).rejects.toThrow(
      "Failed to delete 1 bank connection(s); cleanup will retry",
    );

    expect(job.updateData).toHaveBeenCalledWith({
      teamId: payload.teamId,
      connections: [failedConnection],
    });
    expect(job.data.connections).toEqual([failedConnection]);

    deleteConnection.mockImplementation(() => Promise.resolve({}));
    const result = await processor.process(job);

    expect(
      deleteConnection.mock.calls.filter(
        ([input]) => input.id === successfulConnection.referenceId,
      ),
    ).toHaveLength(1);
    expect(
      deleteConnection.mock.calls.filter(
        ([input]) => input.id === failedConnection.referenceId,
      ),
    ).toHaveLength(2);
    expect(result).toEqual({
      teamId: payload.teamId,
      connectionsDeleted: 1,
    });
  });
});
