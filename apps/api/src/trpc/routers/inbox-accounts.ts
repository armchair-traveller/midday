import {
  connectInboxAccountSchema,
  deleteInboxAccountSchema,
  exchangeCodeForAccountSchema,
  // initialSetupInboxAccountSchema,
  syncInboxAccountSchema,
} from "@api/schemas/inbox-accounts";
import {
  createTRPCRouter,
  featureOwnerProcedure,
  featureProtectedProcedure,
} from "@api/trpc/init";
import {
  deleteInboxAccount,
  getInboxAccountById,
  getInboxAccounts,
} from "@midday/db/queries";
import { InboxConnector } from "@midday/inbox/connector";
import { encryptOAuthState } from "@midday/inbox/utils";
import { createLoggerWithContext } from "@midday/logger";
import { schedules, tasks } from "@trigger.dev/sdk";
import { TRPCError } from "@trpc/server";

const logger = createLoggerWithContext("trpc:inbox-accounts");
const inboxProviderOwnerProcedure = featureOwnerProcedure("inboxProviders");
const inboxProviderProtectedProcedure =
  featureProtectedProcedure("inboxProviders");

export const inboxAccountsRouter = createTRPCRouter({
  get: inboxProviderProtectedProcedure.query(
    async ({ ctx: { db, teamId } }) => {
      return getInboxAccounts(db, teamId!);
    },
  ),

  connect: inboxProviderOwnerProcedure
    .input(connectInboxAccountSchema)
    .mutation(async ({ ctx: { db, teamId, session }, input }) => {
      if (!teamId) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Team not found",
        });
      }

      try {
        // Encrypt state to prevent tampering with teamId
        const state = encryptOAuthState({
          teamId,
          userId: session.user.id,
          provider: input.provider,
          source: "inbox",
          redirectPath: input.redirectPath,
        });

        const connector = new InboxConnector(input.provider, db);
        return connector.connect(state);
      } catch (error) {
        logger.error("Failed to connect to inbox account", {
          error: error instanceof Error ? error.message : String(error),
        });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to connect to inbox account",
        });
      }
    }),

  exchangeCodeForAccount: inboxProviderOwnerProcedure
    .input(exchangeCodeForAccountSchema)
    .query(async ({ ctx: { db, teamId }, input }) => {
      try {
        const connector = new InboxConnector(input.provider, db);

        const account = await connector.exchangeCodeForAccount({
          code: input.code,
          teamId: teamId!,
        });

        return account;
      } catch (error) {
        logger.error("Failed to exchange code for account", {
          error: error instanceof Error ? error.message : String(error),
        });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to exchange code for account",
        });
      }
    }),

  delete: inboxProviderOwnerProcedure
    .input(deleteInboxAccountSchema)
    .mutation(async ({ ctx: { db, teamId }, input }) => {
      const data = await deleteInboxAccount(db, {
        id: input.id,
        teamId: teamId!,
      });

      if (data?.scheduleId) {
        await schedules.del(data.scheduleId);
      }

      return data;
    }),

  sync: inboxProviderProtectedProcedure
    .input(syncInboxAccountSchema)
    .mutation(async ({ input, ctx: { db, teamId } }) => {
      // Verify the inbox account belongs to the caller's team
      const account = await getInboxAccountById(db, {
        id: input.id,
        teamId: teamId!,
      });

      if (!account) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Inbox account not found",
        });
      }

      const event = await tasks.trigger("sync-inbox-account", {
        id: input.id,
        teamId: teamId!,
        manualSync: input.manualSync || false,
      });

      return event;
    }),

  // initialSetup: protectedProcedure
  //   .input(initialSetupInboxAccountSchema)
  //   .mutation(async ({ input, ctx: { teamId } }) => {
  //     const job = await triggerJob(
  //       "initial-setup",
  //       {
  //         inboxAccountId: input.inboxAccountId,
  //         teamId: teamId!,
  //       },
  //       "inbox-provider",
  //     );

  //     return { id: job.id };
  //   }),
});
