import { getPrimaryDb } from "@midday/db/client";
import { getTeamById } from "@midday/db/queries";
import type { Job } from "bullmq";
import type { DeleteTeamPayload } from "../../schemas/teams";
import { getDb } from "../../utils/db";
import { BaseProcessor } from "../base";

/**
 * Delete team processor
 *
 * Handles cleanup tasks when a team is deleted:
 * - Delete bank connections via banking API
 *
 * Note: Subscription cancellation is handled manually by the user via the
 * customer portal before team deletion. The UI prompts users to cancel
 * their subscription first.
 *
 * Data is passed in payload since team is deleted before job runs.
 */
export class DeleteTeamProcessor extends BaseProcessor<DeleteTeamPayload> {
  async process(job: Job<DeleteTeamPayload>): Promise<{
    teamId: string;
    connectionsDeleted: number;
  }> {
    const { teamId, connections } = job.data;

    this.logger.info("Starting team deletion cleanup", {
      jobId: job.id,
      teamId,
      connectionsCount: connections.length,
    });

    // This job is deliberately enqueued before the API deletes the team so a
    // queue outage cannot strand provider credentials after the database rows
    // have been removed. The queue may start processing concurrently with the
    // delete transaction, though, so the primary database is the commit
    // barrier: external cleanup must not begin while the team still exists.
    // Throwing keeps the job retryable. If the live owner revalidation rejects
    // the deletion, every attempt stops here without touching a provider.
    const team = await getTeamById(getPrimaryDb(getDb()), teamId);

    if (team) {
      this.logger.info("Team deletion is not committed; deferring cleanup", {
        jobId: job.id,
        teamId,
      });
      throw new Error("Team deletion is not committed; cleanup deferred");
    }

    // Delete bank connections
    const { connectionsDeleted, failedConnections } =
      await this.deleteBankConnections(teamId, connections);

    if (failedConnections.length > 0) {
      // Preserve only failed work in Redis before throwing so BullMQ retries do
      // not normally repeat provider deletions that already succeeded. The
      // provider call and Redis update cannot be atomic, so provider deletion
      // endpoints must still tolerate a repeated delete after a process crash.
      await job.updateData({
        ...job.data,
        connections: failedConnections,
      });

      throw new Error(
        `Failed to delete ${failedConnections.length} bank connection(s); cleanup will retry`,
      );
    }

    this.logger.info("Team deletion cleanup completed", {
      teamId,
      connectionsDeleted,
    });

    return {
      teamId,
      connectionsDeleted,
    };
  }

  private async deleteBankConnections(
    teamId: string,
    connections: DeleteTeamPayload["connections"],
  ): Promise<{
    connectionsDeleted: number;
    failedConnections: DeleteTeamPayload["connections"];
  }> {
    if (connections.length === 0) {
      this.logger.info("No bank connections to delete", { teamId });
      return { connectionsDeleted: 0, failedConnections: [] };
    }

    this.logger.info("Deleting bank connections", {
      teamId,
      count: connections.length,
    });

    // Keep the internal API client out of the worker startup path, but always
    // attempt cleanup for references captured before team deletion. If the API
    // still has banking disabled, its feature gate rejects the calls and the
    // failed references remain in the job payload for a later retry.
    const { trpc } = await import("@midday/trpc");

    const deletePromises = connections.map(async (connection) => {
      if (!connection.referenceId) {
        return { connection, deleted: false, failed: false };
      }

      try {
        await trpc.banking.deleteConnection.mutate({
          id: connection.referenceId,
          provider: connection.provider as
            | "gocardless"
            | "teller"
            | "plaid"
            | "enablebanking",
          accessToken: connection.accessToken ?? undefined,
        });
        return { connection, deleted: true, failed: false };
      } catch (error) {
        this.logger.warn("Failed to delete connection from provider", {
          teamId,
          referenceId: connection.referenceId,
          provider: connection.provider,
          error: error instanceof Error ? error.message : "Unknown error",
        });
        return { connection, deleted: false, failed: true };
      }
    });

    const results = await Promise.all(deletePromises);
    const connectionsDeleted = results.filter(
      (result) => result.deleted,
    ).length;
    const failedConnections = results
      .filter((result) => result.failed)
      .map((result) => result.connection);

    this.logger.info("Bank connections deletion completed", {
      teamId,
      attempted: connections.length,
      deleted: connectionsDeleted,
      failed: failedConnections.length,
    });

    return { connectionsDeleted, failedConnections };
  }
}
