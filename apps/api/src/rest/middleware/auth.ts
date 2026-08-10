import { getActiveTeamRole } from "@api/rest/utils/team-authorization";
import { verifyAccessToken } from "@api/utils/auth";
import { expandScopes } from "@api/utils/scopes";
import { isValidApiKeyFormat } from "@db/utils/api-keys";
import { apiKeyCache } from "@midday/cache/api-key-cache";
import { userCache } from "@midday/cache/user-cache";
import { getPrimaryDb } from "@midday/db/client";
import {
  getApiKeyByToken,
  getUserById,
  updateApiKeyLastUsedAt,
  validateAccessToken,
} from "@midday/db/queries";
import { hash } from "@midday/encryption";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

export const withAuth: MiddlewareHandler = async (c, next) => {
  const authHeader = c.req.header("Authorization");

  if (!authHeader) {
    throw new HTTPException(401, { message: "Authorization header required" });
  }

  const [scheme, token] = authHeader.split(" ");

  if (scheme !== "Bearer") {
    throw new HTTPException(401, { message: "Invalid authorization scheme" });
  }

  if (!token) {
    throw new HTTPException(401, { message: "Token required" });
  }

  const db = c.get("db");
  const primaryDb = getPrimaryDb(db);

  // Handle Supabase JWT tokens (try to verify as JWT first)
  const supabaseSession = await verifyAccessToken(token);
  if (supabaseSession) {
    // Get user from database to get team info
    const user = await getUserById(primaryDb, supabaseSession.user.id);

    if (!user) {
      throw new HTTPException(401, { message: "User not found" });
    }

    const teamRole = await getActiveTeamRole(db, user.teamId, user.id);

    const session = {
      teamId: user.teamId,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.fullName,
      },
    };

    c.set("session", session);
    c.set("teamId", session.teamId);
    c.set("teamRole", teamRole);
    c.set("authType", "jwt");
    c.set("user", user);
    c.set("scopes", expandScopes(["apis.all"]));

    await next();
    return;
  }

  // Handle OAuth access tokens (start with mid_access_token_)
  if (token.startsWith("mid_access_token_")) {
    const tokenData = await validateAccessToken(primaryDb, token);

    if (!tokenData?.user) {
      throw new HTTPException(401, {
        message: "Invalid or expired access token",
      });
    }

    let user = await userCache.get(tokenData.user.id);

    if (!user) {
      user = await getUserById(primaryDb, tokenData.user.id);
      if (user) {
        await userCache.set(tokenData.user.id, user);
      }
    }

    if (!user) {
      throw new HTTPException(401, { message: "User not found" });
    }

    const teamRole = await getActiveTeamRole(
      db,
      tokenData.teamId,
      tokenData.user.id,
    );

    const session = {
      teamId: tokenData.teamId,
      user: {
        id: tokenData.user.id,
        email: tokenData.user.email,
        full_name: tokenData.user.fullName,
      },
      oauth: {
        applicationId: tokenData.applicationId,
        clientId: tokenData.application?.clientId,
        applicationName: tokenData.application?.name,
      },
    };

    c.set("session", session);
    c.set("teamId", session.teamId);
    c.set("teamRole", teamRole);
    c.set("authType", "oauth");
    c.set("user", user);
    c.set("scopes", expandScopes(tokenData.scopes ?? []));

    await next();
    return;
  }

  // Handle API keys (start with mid_ but not mid_access_token_)
  if (!token.startsWith("mid_") || !isValidApiKeyFormat(token)) {
    throw new HTTPException(401, { message: "Invalid token format" });
  }

  const keyHash = hash(token);

  // API-key existence, team, user, and scopes must always come from the
  // primary database so revocation is immediate. The cache is maintained only
  // as a non-authoritative copy and is never read to authorize a request.
  const apiKey = await getApiKeyByToken(primaryDb, keyHash);

  if (!apiKey) {
    void apiKeyCache.delete(keyHash).catch(() => undefined);
    throw new HTTPException(401, { message: "Invalid API key" });
  }

  void apiKeyCache.set(keyHash, apiKey).catch(() => undefined);

  // Check cache first for user
  let user = await userCache.get(apiKey.userId);

  if (!user) {
    // If not in cache, query database
    user = await getUserById(primaryDb, apiKey.userId);
    if (user) {
      // Store in cache for future requests
      await userCache.set(apiKey.userId, user);
    }
  }

  if (!user) {
    throw new HTTPException(401, { message: "User not found" });
  }

  const teamRole = await getActiveTeamRole(db, apiKey.teamId, apiKey.userId);

  const session = {
    teamId: apiKey.teamId,
    user: {
      id: user.id,
      email: user.email,
      full_name: user.fullName,
    },
  };

  c.set("session", session);
  c.set("teamId", session.teamId);
  c.set("teamRole", teamRole);
  c.set("authType", "apiKey");
  c.set("user", user);
  c.set("scopes", expandScopes(apiKey.scopes ?? []));

  // Update last used at
  void updateApiKeyLastUsedAt(primaryDb, apiKey.id).catch(() => undefined);

  await next();
};
