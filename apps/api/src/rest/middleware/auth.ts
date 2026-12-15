import { extractSession, verifySupabaseJwtPayload } from "@api/utils/auth";
import { expandScopes } from "@api/utils/scopes";
import { apiKeyCache } from "@midday/cache/api-key-cache";
import { userCache } from "@midday/cache/user-cache";
import {
  getApiKeyByToken,
  getUserById,
  updateApiKeyLastUsedAt,
} from "@midday/db/queries";
import { isValidApiKeyFormat } from "@midday/db/utils/api-keys";
import { hash } from "@midday/encryption";
import { logger } from "@midday/logger";
import { isAllowedOwnerEmail } from "@midday/utils/owner-auth";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

export interface WithAuthDeps {
  getUserById?: typeof getUserById;
  getApiKeyByToken?: typeof getApiKeyByToken;
  updateApiKeyLastUsedAt?: typeof updateApiKeyLastUsedAt;
}

export function createWithAuth(deps: WithAuthDeps = {}): MiddlewareHandler {
  const resolveUserById = deps.getUserById ?? getUserById;
  const resolveApiKeyByToken = deps.getApiKeyByToken ?? getApiKeyByToken;
  const touchApiKeyLastUsedAt =
    deps.updateApiKeyLastUsedAt ?? updateApiKeyLastUsedAt;

  return async (c, next) => {
    const authHeader = c.req.header("Authorization");

    if (!authHeader) {
      throw new HTTPException(401, {
        message: "Authorization header required",
      });
    }

    const [scheme, token] = authHeader.split(" ");

    if (scheme !== "Bearer") {
      throw new HTTPException(401, {
        message: "Invalid authorization scheme",
      });
    }

    if (!token) {
      throw new HTTPException(401, { message: "Token required" });
    }

    const db = c.get("db");

    // Handle Supabase JWT tokens (try to verify as JWT first)
    const jwtPayload = await verifySupabaseJwtPayload(token);
    if (jwtPayload) {
      const supabaseSession = extractSession(jwtPayload);
      if (!supabaseSession) {
        throw new HTTPException(403, {
          message: "Forbidden: owner access required",
        });
      }

      const user = await resolveUserById(db, supabaseSession.user.id);

      if (!user) {
        throw new HTTPException(401, { message: "User not found" });
      }

      if (!isAllowedOwnerEmail(user.email)) {
        throw new HTTPException(403, {
          message: "Forbidden: owner access required",
        });
      }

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
      c.set("user", user);
      c.set("scopes", expandScopes(["apis.all"]));

      await next();
      return;
    }

    // Handle API keys (start with mid_)
    if (!token.startsWith("mid_") || !isValidApiKeyFormat(token)) {
      throw new HTTPException(401, { message: "Invalid token format" });
    }

    const keyHash = hash(token);

    // Check cache first for API key (no-op cache ensures fail-closed revocation)
    let apiKey = await apiKeyCache.get(keyHash);

    if (!apiKey) {
      apiKey = await resolveApiKeyByToken(db, keyHash);
      if (apiKey) {
        await apiKeyCache.set(keyHash, apiKey);
      }
    }

    if (!apiKey) {
      throw new HTTPException(401, { message: "Invalid API key" });
    }

    let user = await userCache.get(apiKey.userId);

    if (!user) {
      user = await resolveUserById(db, apiKey.userId);
      if (user) {
        await userCache.set(apiKey.userId, user);
      }
    }

    if (!user) {
      throw new HTTPException(401, { message: "User not found" });
    }

    if (!isAllowedOwnerEmail(user.email)) {
      throw new HTTPException(403, {
        message: "Forbidden: owner access required",
      });
    }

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
    c.set("user", user);
    c.set("scopes", expandScopes(apiKey.scopes ?? []));

    try {
      await touchApiKeyLastUsedAt(db, apiKey.id);
    } catch (error) {
      logger.warn("Failed to update API key lastUsedAt", {
        apiKeyId: apiKey.id,
        error,
      });
    }

    await next();
  };
}

export const withAuth: MiddlewareHandler = createWithAuth();
