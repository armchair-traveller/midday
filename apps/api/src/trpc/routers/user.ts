import { updateUserSchema } from "@api/schemas/users";
import { getResendClient } from "@api/services/resend";
import { createAdminClient } from "@api/services/supabase";
import { createTRPCRouter, protectedProcedure } from "@api/trpc/init";
import { withRetryOnPrimary } from "@api/utils/db-retry";
import { teamCache } from "@midday/cache/team-cache";
import { userCache } from "@midday/cache/user-cache";
import {
  deleteUser,
  getUserById,
  getUserInvites,
  switchUserTeam,
  updateUser,
} from "@midday/db/queries";
import { generateFileKey } from "@midday/encryption";
import { logger } from "@midday/logger";
import { isAllowedOwnerEmail } from "@midday/utils/owner-auth";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

export const userRouter = createTRPCRouter({
  me: protectedProcedure.query(async ({ ctx: { db, session } }) => {
    const result = await withRetryOnPrimary(db, async (dbInstance) =>
      getUserById(dbInstance, session.user.id),
    );

    if (!result) {
      return undefined;
    }

    return {
      ...result,
      fileKey: result.teamId ? await generateFileKey(result.teamId) : null,
    };
  }),

  update: protectedProcedure
    .input(updateUserSchema)
    .mutation(async ({ ctx: { db, session }, input }) => {
      if (input.email !== undefined) {
        const normalizedEmail = input.email.trim().toLowerCase();

        if (!isAllowedOwnerEmail(normalizedEmail)) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "This email address is not in ALLOWED_OWNER_EMAILS. Add it to ALLOWED_OWNER_EMAILS before changing your account email.",
          });
        }

        const supabaseAdmin = await createAdminClient();
        const { error: authError } =
          await supabaseAdmin.auth.admin.updateUserById(session.user.id, {
            email: normalizedEmail,
            email_confirm: true,
          });

        if (authError) {
          logger.error("Failed to sync email update to Supabase Auth", {
            userId: session.user.id,
            error: authError.message,
          });

          throw new TRPCError({
            code:
              typeof authError.status === "number" &&
              authError.status >= 400 &&
              authError.status < 500
                ? "BAD_REQUEST"
                : "INTERNAL_SERVER_ERROR",
            message:
              authError.message || "Failed to update authentication email.",
          });
        }

        const updated = await updateUser(db, {
          id: session.user.id,
          ...input,
          email: normalizedEmail,
        });

        try {
          await userCache.delete(session.user.id);
        } catch {
          // Non-fatal — cache will expire naturally
        }

        return updated;
      }

      return updateUser(db, {
        id: session.user.id,
        ...input,
      });
    }),

  switchTeam: protectedProcedure
    .input(z.object({ teamId: z.string().uuid() }))
    .mutation(async ({ ctx: { db, session }, input }) => {
      let result: Awaited<ReturnType<typeof switchUserTeam>>;

      try {
        result = await switchUserTeam(db, {
          userId: session.user.id,
          teamId: input.teamId,
        });
      } catch {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You are not a member of this team",
        });
      }

      try {
        await Promise.all([
          teamCache.invalidateForUser(session.user.id, result.previousTeamId),
          teamCache.invalidateForUser(session.user.id, input.teamId),
        ]);
      } catch {
        // Non-fatal — cache will expire naturally
      }

      return result;
    }),

  delete: protectedProcedure.mutation(async ({ ctx: { db, session } }) => {
    const supabaseAdmin = await createAdminClient();
    const resendClient = getResendClient();
    const audienceId = process.env.RESEND_AUDIENCE_ID?.trim();

    // Delete DB rows (including sole-member teams) before deleting the Auth
    // user so `users_on_team` memberships are still readable prior to cascade.
    const data = await deleteUser(db, session.user.id);

    const { error: authError } = await supabaseAdmin.auth.admin.deleteUser(
      session.user.id,
    );

    if (authError) {
      logger.error("Failed to delete Supabase Auth user", {
        userId: session.user.id,
        error: authError.message,
      });

      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message:
          authError.message || "Failed to delete authentication account.",
      });
    }

    try {
      await userCache.delete(session.user.id);
    } catch {
      // Non-fatal — cache will expire naturally
    }

    if (resendClient && audienceId && session.user.email) {
      try {
        await resendClient.contacts.remove({
          email: session.user.email,
          audienceId,
        });
      } catch (error) {
        logger.warn("Failed to remove deleted user from Resend audience", {
          userId: session.user.id,
          error,
        });
      }
    }

    return data;
  }),

  invites: protectedProcedure.query(async ({ ctx: { db, session } }) => {
    if (!session.user.email) {
      return [];
    }

    return getUserInvites(db, session.user.email);
  }),
});
