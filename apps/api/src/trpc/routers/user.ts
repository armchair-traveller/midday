import { updateUserSchema } from "@api/schemas/users";
import { getResend, isResendConfigured } from "@api/services/resend";
import { createAdminClient } from "@api/services/supabase";
import { createTRPCRouter, protectedProcedure } from "@api/trpc/init";
import { teamCache } from "@midday/cache/team-cache";
import { getPrimaryDb } from "@midday/db/client";
import {
  deleteUser,
  getTeamById,
  getTeamMembersByTeamId,
  getTeamsByUserId,
  getUserById,
  getUserInvites,
  switchUserTeam,
  updateUser,
} from "@midday/db/queries";
import { generateFileKey } from "@midday/encryption";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

export const userRouter = createTRPCRouter({
  me: protectedProcedure.query(async ({ ctx: { db, session, teamId } }) => {
    const primaryDb = getPrimaryDb(db);
    const [result, authorizedTeam] = await Promise.all([
      getUserById(primaryDb, session.user.id),
      teamId ? getTeamById(primaryDb, teamId) : null,
    ]);

    if (!result) {
      return undefined;
    }

    return {
      ...result,
      teamId,
      team: authorizedTeam
        ? {
            id: authorizedTeam.id,
            name: authorizedTeam.name,
            logoUrl: authorizedTeam.logoUrl,
            email: authorizedTeam.email,
            plan: authorizedTeam.plan,
            subscriptionStatus: authorizedTeam.subscriptionStatus,
            inboxId: authorizedTeam.inboxId,
            createdAt: authorizedTeam.createdAt,
            countryCode: authorizedTeam.countryCode,
            canceledAt: authorizedTeam.canceledAt,
            baseCurrency: authorizedTeam.baseCurrency,
          }
        : null,
      fileKey: teamId ? await generateFileKey(teamId, session.user.id) : null,
    };
  }),

  update: protectedProcedure
    .input(updateUserSchema)
    .mutation(async ({ ctx: { db, session }, input }) => {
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
        result = await switchUserTeam(getPrimaryDb(db), {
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
    const primaryDb = getPrimaryDb(db);
    const teams = await getTeamsByUserId(primaryDb, session.user.id);
    const ownedTeams = teams.filter((team) => team.role === "owner" && team.id);
    const ownedTeamMembers = await Promise.all(
      ownedTeams.map(async (team) => ({
        team,
        members: await getTeamMembersByTeamId(primaryDb, team.id!),
      })),
    );

    const blocksDeletion = ownedTeamMembers.some(({ members }) => {
      const ownerCount = members.filter(
        (member) => member.role === "owner",
      ).length;
      return members.length > 1 && ownerCount === 1;
    });

    if (blocksDeletion) {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "Transfer ownership or delete teams where you are the only owner before deleting your account",
      });
    }

    const supabaseAdmin = await createAdminClient();

    // Commit database invariants before deleting the external auth identity.
    // If the database rejects deletion (for example, the last-owner trigger),
    // the user must retain the ability to sign in and resolve it.
    const data = await deleteUser(primaryDb, session.user.id);

    const externalDeletes: Promise<unknown>[] = [
      supabaseAdmin.auth.admin.deleteUser(session.user.id),
    ];

    if (
      isResendConfigured() &&
      process.env.RESEND_AUDIENCE_ID &&
      session.user.email
    ) {
      externalDeletes.push(
        getResend().contacts.remove({
          email: session.user.email,
          audienceId: process.env.RESEND_AUDIENCE_ID,
        }),
      );
    }

    await Promise.all(externalDeletes);

    return data;
  }),

  invites: protectedProcedure.query(async ({ ctx: { db, session } }) => {
    if (!session.user.email) {
      return [];
    }

    return getUserInvites(db, session.user.email);
  }),
});
