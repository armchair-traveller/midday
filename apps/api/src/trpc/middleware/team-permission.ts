import type { Session } from "@api/utils/auth";
import { type Database, getPrimaryDb } from "@midday/db/client";
import { createLoggerWithContext } from "@midday/logger";
import { TRPCError } from "@trpc/server";

const DEBUG_PERF = process.env.DEBUG_PERF === "true";
const perfLogger = createLoggerWithContext("perf:trpc");
const teamPermissionLogger = createLoggerWithContext("trpc:team-permission");

type TeamResolution = {
  teamId: string | null;
  teamRole: TeamRole | null;
};

export type TeamRole = "owner" | "member";

async function resolveTeamPermission(
  session: Session | undefined | null,
  db: Database,
  procedurePath?: string,
  requestId?: string,
  cfRay?: string,
): Promise<TeamResolution> {
  const resolveStart = DEBUG_PERF ? performance.now() : 0;
  const userId = session?.user?.id;

  if (!userId) {
    teamPermissionLogger.warn("permission denied: missing user id", {
      procedurePath,
      hasSession: !!session,
      requestId,
      cfRay,
    });
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "No permission to access this team",
    });
  }

  const dbStart = DEBUG_PERF ? performance.now() : 0;
  const result = await getPrimaryDb(db).query.users.findFirst({
    with: {
      usersOnTeams: {
        columns: {
          id: true,
          role: true,
          teamId: true,
        },
      },
    },
    where: (users, { eq }) => eq(users.id, userId),
  });
  const dbMs = DEBUG_PERF ? performance.now() - dbStart : 0;

  if (!result) {
    teamPermissionLogger.warn("permission denied: user not found", {
      procedurePath,
      userId,
      requestId,
      cfRay,
    });
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "User not found",
    });
  }

  const teamId = result.teamId;
  let teamRole: TeamRole | null = null;

  if (teamId !== null) {
    const membership = result.usersOnTeams.find(
      (membership) => membership.teamId === teamId,
    );

    if (!membership?.role) {
      teamPermissionLogger.warn("permission denied: user has no team access", {
        procedurePath,
        userId,
        teamId,
        requestId,
        cfRay,
      });
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "No permission to access this team",
      });
    }

    teamRole = membership.role;
  }

  if (DEBUG_PERF) {
    perfLogger.info("teamPermission", {
      totalMs: +(performance.now() - resolveStart).toFixed(2),
      dbQueryMs: +dbMs.toFixed(2),
      teamId,
      teamRole,
    });
  }

  return { teamId, teamRole };
}

export const withTeamPermission = async <
  TContext extends {
    session?: Session | null;
    db: Database;
    requestId?: string;
    cfRay?: string;
  },
  TReturn,
>(opts: {
  ctx: TContext;
  procedurePath?: string;
  next: (opts: {
    ctx: TContext & {
      teamId: string | null;
      teamRole: TeamRole | null;
    };
  }) => Promise<TReturn>;
}) => {
  const { ctx, next } = opts;
  const { teamId, teamRole } = await resolveTeamPermission(
    ctx.session,
    ctx.db,
    opts.procedurePath,
    ctx.requestId,
    ctx.cfRay,
  );

  return next({
    ctx: {
      ...ctx,
      teamId,
      teamRole,
    },
  });
};
