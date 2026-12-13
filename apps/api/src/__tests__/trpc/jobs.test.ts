import { describe, expect, test } from "bun:test";
import { createCallerFactory } from "../../trpc/init";
import { jobsRouter } from "../../trpc/routers/jobs";
import { createTestContext } from "../helpers/test-context";
import { mocks } from "../setup";

const createCaller = createCallerFactory(jobsRouter);

describe("tRPC: jobs.getStatus", () => {
  test("returns completed status for inline serverless execution", async () => {
    const caller = createCaller(createTestContext());
    const result = await caller.getStatus({ jobId: "job-123" });

    expect(result).toEqual({
      id: "job-123",
      status: "completed",
      progress: 100,
    });
  });

  test("rejects when team id is missing", async () => {
    mocks.simulateMissingTeamOnce();
    const caller = createCaller(createTestContext());

    await expect(caller.getStatus({ jobId: "job-123" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Team ID is required",
    });
  });
});
