import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { usersInAuth } from "../auth-schema";
import {
  createAccessToken,
  createAuthorizationCode,
  exchangeAuthorizationCode,
  refreshAccessToken,
} from "../queries/oauth-flow";
import {
  oauthAccessTokens,
  oauthApplications,
  teams,
  users,
  usersOnTeam,
} from "../schema";
import {
  getTestDatabase,
  isTestDatabaseAvailable,
} from "./helpers/test-database";

const SKIP = !isTestDatabaseAvailable();
const TEAM_ID = "82000000-0000-4000-8000-000000000001";
const OWNER_ID = "82000000-0000-4000-8000-000000000002";
const APPLICATION_ID = "82000000-0000-4000-8000-000000000003";
const REDIRECT_URI = "https://example.com/oauth/callback";

describe.skipIf(SKIP)("OAuth token claim concurrency", () => {
  const db = getTestDatabase();

  beforeAll(async () => {
    await db.delete(teams).where(eq(teams.id, TEAM_ID));
    await db.delete(users).where(eq(users.id, OWNER_ID));
    await db.delete(usersInAuth).where(eq(usersInAuth.id, OWNER_ID));

    await db.transaction(async (tx) => {
      await tx.insert(usersInAuth).values({ id: OWNER_ID });
      await tx
        .insert(users)
        .values({
          id: OWNER_ID,
          email: "oauth-concurrency@example.com",
        })
        .onConflictDoUpdate({
          target: users.id,
          set: { email: "oauth-concurrency@example.com" },
        });
      await tx.insert(teams).values({
        id: TEAM_ID,
        name: "OAuth Concurrency Team",
        inboxId: "oauth-concurrency-team",
      });
      await tx.insert(usersOnTeam).values({
        userId: OWNER_ID,
        teamId: TEAM_ID,
        role: "owner",
      });
    });

    await db.insert(oauthApplications).values({
      id: APPLICATION_ID,
      name: "Concurrency Test App",
      slug: "oauth-concurrency-test-app",
      redirectUris: [REDIRECT_URI],
      clientId: "mid_client_oauth_concurrency",
      scopes: ["transactions.read"],
      teamId: TEAM_ID,
      createdBy: OWNER_ID,
      active: true,
    });
  });

  afterAll(async () => {
    await db.delete(teams).where(eq(teams.id, TEAM_ID));
    await db.delete(users).where(eq(users.id, OWNER_ID));
    await db.delete(usersInAuth).where(eq(usersInAuth.id, OWNER_ID));
  });

  test("an authorization code can mint only one token row", async () => {
    const authorizationCode = await createAuthorizationCode(db, {
      applicationId: APPLICATION_ID,
      userId: OWNER_ID,
      teamId: TEAM_ID,
      scopes: ["transactions.read"],
      redirectUri: REDIRECT_URI,
    });

    const attempts = await Promise.allSettled([
      exchangeAuthorizationCode(
        db,
        authorizationCode!.code,
        REDIRECT_URI,
        APPLICATION_ID,
      ),
      exchangeAuthorizationCode(
        db,
        authorizationCode!.code,
        REDIRECT_URI,
        APPLICATION_ID,
      ),
    ]);

    expect(
      attempts.filter((attempt) => attempt.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      attempts.filter((attempt) => attempt.status === "rejected"),
    ).toHaveLength(1);

    const rows = await db
      .select({ id: oauthAccessTokens.id, revoked: oauthAccessTokens.revoked })
      .from(oauthAccessTokens)
      .where(
        and(
          eq(oauthAccessTokens.applicationId, APPLICATION_ID),
          eq(oauthAccessTokens.userId, OWNER_ID),
        ),
      );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.revoked).toBe(true);
  });

  test("a rotating refresh token can mint only one replacement", async () => {
    await db
      .delete(oauthAccessTokens)
      .where(eq(oauthAccessTokens.applicationId, APPLICATION_ID));
    const initial = await createAccessToken(db, {
      applicationId: APPLICATION_ID,
      userId: OWNER_ID,
      teamId: TEAM_ID,
      scopes: ["transactions.read"],
    });

    const attempts = await Promise.allSettled([
      refreshAccessToken(db, {
        refreshToken: initial.refreshToken,
        applicationId: APPLICATION_ID,
      }),
      refreshAccessToken(db, {
        refreshToken: initial.refreshToken,
        applicationId: APPLICATION_ID,
      }),
    ]);

    expect(
      attempts.filter((attempt) => attempt.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      attempts.filter((attempt) => attempt.status === "rejected"),
    ).toHaveLength(1);

    const activeRows = await db
      .select({ id: oauthAccessTokens.id })
      .from(oauthAccessTokens)
      .where(
        and(
          eq(oauthAccessTokens.applicationId, APPLICATION_ID),
          eq(oauthAccessTokens.userId, OWNER_ID),
          eq(oauthAccessTokens.revoked, false),
        ),
      );

    expect(activeRows).toHaveLength(1);
  });
});
