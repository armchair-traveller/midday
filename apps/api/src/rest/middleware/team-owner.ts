import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

export const withTeamOwner: MiddlewareHandler = async (c, next) => {
  if (c.get("teamRole") !== "owner") {
    throw new HTTPException(403, {
      message: "Team owner access required",
    });
  }

  await next();
};
