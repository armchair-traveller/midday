import { beforeEach, describe, expect, test } from "bun:test";
import type { Context } from "@api/rest/types";
import type { Scope } from "@api/utils/scopes";
import { OpenAPIHono } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { trackerProjectsRouter } from "../../rest/routers/tracker-projects";
import { mockDb, mocks } from "../setup";

const PROJECT_ID = "b3b6e2c2-1f2a-4e3b-9c1d-2a4b6e2c21f2";

function createApp(scopes: Scope[]) {
  const app = new OpenAPIHono<Context>();
  app.use(
    "*",
    createMiddleware<Context>(async (c, next) => {
      c.set("teamId", "test-team-id");
      c.set("db", mockDb as unknown as Context["Variables"]["db"]);
      c.set("scopes", scopes);
      c.set("session", {
        user: { id: "test-user-id", email: "test@example.com" },
      });
      await next();
    }),
  );
  app.route("/tracker-projects", trackerProjectsRouter);
  return app;
}

describe("REST tracker project scopes", () => {
  beforeEach(() => {
    mocks.getTrackerProjects.mockReset();
    mocks.getTrackerProjects.mockImplementation(() => ({
      data: [],
      meta: { hasNextPage: false, hasPreviousPage: false, cursor: null },
    }));
    mocks.upsertTrackerProject.mockClear();
  });

  test("read scope can list tracker projects", async () => {
    const response = await createApp(["tracker-projects.read"]).request(
      "/tracker-projects",
    );

    expect(response.status).toBe(200);
    expect(mocks.getTrackerProjects).toHaveBeenCalledTimes(1);
  });

  test("read scope cannot update tracker projects", async () => {
    const response = await createApp(["tracker-projects.read"]).request(
      `/tracker-projects/${PROJECT_ID}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Updated project" }),
      },
    );

    expect(response.status).toBe(403);
    expect(mocks.upsertTrackerProject).not.toHaveBeenCalled();
  });
});
