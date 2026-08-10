import type { Context } from "@api/rest/types";
import { updateUserSchema, userSchema } from "@api/schemas/users";
import { validateResponse } from "@api/utils/validate-response";
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { getPrimaryDb } from "@midday/db/client";
import { getTeamById, getUserById, updateUser } from "@midday/db/queries";
import { generateFileKey } from "@midday/encryption";
import { withRequiredScope } from "../middleware/scope";

const app = new OpenAPIHono<Context>();

async function getScopedUserResponse(
  db: Parameters<typeof getUserById>[0],
  userId: string,
  teamId: string | null | undefined,
) {
  // Authentication resolves live membership on primary. Keep the user/team
  // metadata in the same consistency domain so a replica cannot pair that
  // authorization decision with a stale active team or stale/null team data.
  const primaryDb = getPrimaryDb(db);
  const [user, team] = await Promise.all([
    getUserById(primaryDb, userId),
    teamId ? getTeamById(primaryDb, teamId) : null,
  ]);

  return user
    ? {
        ...user,
        teamId: teamId ?? null,
        team,
        fileKey: teamId ? await generateFileKey(teamId, userId) : null,
      }
    : null;
}

app.openapi(
  createRoute({
    method: "get",
    path: "/me",
    summary: "Retrieve the current user",
    operationId: "getCurrentUser",
    "x-speakeasy-name-override": "get",
    description: "Retrieve the current user for the authenticated team.",
    tags: ["Users"],
    responses: {
      200: {
        description: "Retrieve the current user for the authenticated team.",
        content: {
          "application/json": {
            schema: userSchema,
          },
        },
      },
    },
    middleware: [withRequiredScope("users.read")],
  }),
  async (c) => {
    const db = c.get("db");
    const session = c.get("session");
    const response = await getScopedUserResponse(
      db,
      session.user.id,
      c.get("teamId"),
    );

    return c.json(validateResponse(response, userSchema));
  },
);

app.openapi(
  createRoute({
    method: "patch",
    path: "/me",
    summary: "Update the current user",
    operationId: "updateCurrentUser",
    "x-speakeasy-name-override": "update",
    description: "Update the current user for the authenticated team.",
    tags: ["Users"],
    request: {
      body: {
        required: true,
        content: {
          "application/json": {
            schema: updateUserSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: "The updated user",
        content: {
          "application/json": {
            schema: userSchema,
          },
        },
      },
    },
    middleware: [withRequiredScope("users.write")],
  }),
  async (c) => {
    const db = c.get("db");
    const session = c.get("session");
    const body = c.req.valid("json");

    await updateUser(db, {
      id: session.user.id,
      ...body,
    });

    const response = await getScopedUserResponse(
      db,
      session.user.id,
      c.get("teamId"),
    );

    return c.json(validateResponse(response, userSchema));
  },
);

export const usersRouter = app;
