import { getJobStatusSchema } from "@api/schemas/jobs";
import { createTRPCRouter, protectedProcedure } from "@api/trpc/init";
import { TRPCError } from "@trpc/server";

export const jobsRouter = createTRPCRouter({
  getStatus: protectedProcedure
    .input(getJobStatusSchema)
    .query(async ({ input, ctx: { teamId } }) => {
      if (!teamId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Team ID is required",
        });
      }

      // Serverless deployment executes operations inline without Redis/BullMQ queues
      return {
        id: input.jobId,
        status: "completed" as const,
        progress: 100,
      };
    }),
});
