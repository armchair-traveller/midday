import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Context } from "@api/rest/types";
import { generateFileKey } from "@midday/encryption";
import { Hono } from "hono";
import { withFileAuth } from "../../rest/middleware/file-auth";
import {
  getProtectedFileHeaders,
  normalizeAndValidatePath,
} from "../../rest/routers/files/utils";
import { mockDb, mocks } from "../setup";

const TEAM_A = "11111111-1111-4111-8111-111111111111";
const TEAM_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function createFileApp() {
  const app = new Hono<Context>();
  app.use("*", async (c, next) => {
    c.set("db", mockDb as never);
    await next();
  });
  app.use("*", withFileAuth("path"));
  app.get("/", (c) =>
    c.json({ teamId: c.get("teamId"), teamRole: c.get("teamRole") }),
  );
  return app;
}

describe("file-key authorization", () => {
  beforeEach(() => {
    mocks.getTeamMemberRole.mockReset();
    mocks.getTeamMemberRole.mockImplementation(() => Promise.resolve("member"));
  });

  afterEach(() => {
    mocks.getTeamMemberRole.mockReset();
    mocks.getTeamMemberRole.mockImplementation(() => Promise.resolve(null));
  });

  test("accepts a user-bound key for a current team member", async () => {
    const key = await generateFileKey(TEAM_A, USER_A);
    const path = encodeURIComponent(`${TEAM_A}/documents/invoice.pdf`);
    const response = await createFileApp().request(`/?path=${path}&fk=${key}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      teamId: TEAM_A,
      teamRole: "member",
    });
    expect(mocks.getTeamMemberRole).toHaveBeenCalledWith(
      expect.anything(),
      TEAM_A,
      USER_A,
    );
  });

  test("rejects an existing key immediately after membership revocation", async () => {
    const key = await generateFileKey(TEAM_A, USER_A);
    mocks.getTeamMemberRole.mockImplementation(() => Promise.resolve(null));
    const path = encodeURIComponent(`${TEAM_A}/documents/invoice.pdf`);

    const response = await createFileApp().request(`/?path=${path}&fk=${key}`);

    expect(response.status).toBe(403);
  });

  test("rejects a key used for another team's path before membership lookup", async () => {
    const key = await generateFileKey(TEAM_A, USER_A);
    const path = encodeURIComponent(`${TEAM_B}/documents/invoice.pdf`);

    const response = await createFileApp().request(`/?path=${path}&fk=${key}`);

    expect(response.status).toBe(401);
    expect(mocks.getTeamMemberRole).not.toHaveBeenCalled();
  });

  test("binds authorization to the route's path when both path names are supplied", async () => {
    const key = await generateFileKey(TEAM_A, USER_A);
    const victimPath = encodeURIComponent(
      `${TEAM_B}/documents/victim-invoice.pdf`,
    );
    const attackerPath = encodeURIComponent(
      `${TEAM_A}/documents/attacker-file.pdf`,
    );

    const response = await createFileApp().request(
      `/?path=${victimPath}&filePath=${attackerPath}&fk=${key}`,
    );

    expect(response.status).toBe(401);
    expect(mocks.getTeamMemberRole).not.toHaveBeenCalled();
  });

  test.each([
    `${TEAM_A}/../${TEAM_B}/invoice.pdf`,
    `${TEAM_A}/%2e%2e/${TEAM_B}/invoice.pdf`,
    `${TEAM_A}/%252e%252e/${TEAM_B}/invoice.pdf`,
    `${TEAM_A}/%252525252e%252525252e/${TEAM_B}/invoice.pdf`,
    `${TEAM_A}/documents%2finvoice.pdf`,
    `${TEAM_A}/documents\\invoice.pdf`,
  ])("rejects unsafe storage path %s", (path) => {
    expect(() => normalizeAndValidatePath(path)).toThrow();
  });

  test("prevents protected images from surviving membership revocation in caches", () => {
    const headers = getProtectedFileHeaders("image/png");

    expect(headers["Cache-Control"]).toBe("private, no-store, max-age=0");
    expect(headers["Cache-Control"]).not.toContain("public");
    expect(headers["Cache-Control"]).not.toContain("immutable");
  });
});
