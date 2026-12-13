import type { MiddlewareHandler } from "hono";
import type { Context } from "../types";
import { getClientIp } from "../utils/ip";

/**
 * Middleware that extracts client IP address from standard proxy headers and adds it to context
 */
export const withClientIp: MiddlewareHandler<Context> = async (c, next) => {
  const clientIp = getClientIp(c);
  c.set("clientIp", clientIp);

  await next();
};
