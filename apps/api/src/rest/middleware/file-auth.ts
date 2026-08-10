import type { Context } from "@api/rest/types";
import { getActiveTeamRole } from "@api/rest/utils/team-authorization";
import type { Database } from "@midday/db/client";
import { verifyFileKey } from "@midday/encryption";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { normalizeAndValidatePath } from "../routers/files/utils";

export async function authorizeFileKey(
  db: Database,
  token: string,
  expectedTeamId?: string,
) {
  const fileKey = await verifyFileKey(token);

  if (!fileKey || (expectedTeamId && fileKey.teamId !== expectedTeamId)) {
    throw new HTTPException(401, {
      message: "Invalid file key.",
    });
  }

  const teamRole = await getActiveTeamRole(db, fileKey.teamId, fileKey.userId);

  return { ...fileKey, teamRole };
}

export function withFileAuth(
  pathParameter: "filePath" | "path",
): MiddlewareHandler<Context> {
  return async (c, next) => {
    const fk = c.req.query("fk");

    if (!fk) {
      throw new HTTPException(401, {
        message: "File key (fk) query parameter is required for file access.",
      });
    }

    // Bind authorization to the exact query parameter consumed by the route.
    const filePath = c.req.query(pathParameter);

    if (!filePath) {
      throw new HTTPException(400, {
        message: "File path is required.",
      });
    }

    const { pathTeamId } = normalizeAndValidatePath(filePath);

    const fileKey = await authorizeFileKey(c.get("db"), fk, pathTeamId);

    c.set("teamId", pathTeamId);
    c.set("teamRole", fileKey.teamRole);

    await next();
  };
}
