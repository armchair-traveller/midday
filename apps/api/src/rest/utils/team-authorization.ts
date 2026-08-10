import { type Database, getPrimaryDb } from "@midday/db/client";
import { getTeamMemberRole } from "@midday/db/queries";
import { HTTPException } from "hono/http-exception";

export async function getActiveTeamRole(
  db: Database,
  teamId: string | null | undefined,
  userId: string,
) {
  if (!teamId) {
    return null;
  }

  const role = await getTeamMemberRole(getPrimaryDb(db), teamId, userId);

  if (!role) {
    throw new HTTPException(403, {
      message: "No permission to access this team",
    });
  }

  return role;
}

export async function requireTeamOwner(
  db: Database,
  teamId: string,
  userId: string,
) {
  const role = await getActiveTeamRole(db, teamId, userId);

  if (role !== "owner") {
    throw new HTTPException(403, {
      message: "Team owner access required",
    });
  }
}
