import type { Context } from "@api/rest/types";
import type { MiddlewareHandler } from "hono";
import { rateLimiter } from "hono-rate-limiter";
import { withAuth } from "./auth";
import { withDatabase } from "./db";
import { withClientIp } from "./ip";
import { withPrimaryReadAfterWrite } from "./primary-read-after-write";
import { withRequiredScope } from "./scope";
import { withTeamOwner } from "./team-owner";

const apiRateLimiter = rateLimiter<Context>({
  windowMs: 10 * 60 * 1000, // 10 minutes
  limit: Number(process.env.API_RATE_LIMIT) || 1000,
  keyGenerator: (c) => {
    return c.get("session")?.user?.id ?? "unknown";
  },
  statusCode: 429,
  message: "Rate limit exceeded",
});

/**
 * Public endpoint middleware - only attaches database with smart routing
 * No authentication required
 */
export const publicMiddleware: MiddlewareHandler[] = [
  withClientIp,
  withDatabase,
];

/**
 * Protected endpoint middleware - requires authentication
 * Supports both API keys and OAuth tokens in a single unified middleware
 * Note: withAuth must be first to set session in context
 */
export const protectedMiddleware: MiddlewareHandler[] = [
  withClientIp,
  withDatabase,
  withAuth,
  apiRateLimiter,
  withPrimaryReadAfterWrite,
];

export const ownerAuthorizationMiddleware: MiddlewareHandler[] = [
  withRequiredScope("teams.write"),
  withTeamOwner,
];

export const ownerMiddleware: MiddlewareHandler[] = [
  withClientIp,
  withDatabase,
  withAuth,
  ...ownerAuthorizationMiddleware,
  apiRateLimiter,
  withPrimaryReadAfterWrite,
];

export const fileMiddleware: MiddlewareHandler[] = [
  withClientIp,
  withDatabase,
  withAuth,
];

export { withRuntimeFeature } from "./runtime-feature";
export { withRequiredScope } from "./scope";
export { withTeamOwner } from "./team-owner";
