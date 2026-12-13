import type { Context } from "@api/rest/types";
import type { Context as HonoContext } from "hono";

const IP_HEADERS = [
  "x-vercel-forwarded-for",
  "cf-connecting-ip",
  "x-forwarded-for",
  "x-real-ip",
] as const;

function extractFirstIp(headerValue: string | undefined): string | null {
  if (!headerValue) {
    return null;
  }

  const firstIp = headerValue.split(",")[0]?.trim();
  return firstIp || null;
}

/**
 * Extract client IP address from standard proxy/CDN headers.
 * Uses request headers only so this helper stays compatible with Node.js and
 * Vercel serverless runtimes (no Bun-specific runtime imports).
 *
 * Precedence:
 * 1. x-vercel-forwarded-for (first hop)
 * 2. cf-connecting-ip
 * 3. x-forwarded-for (first hop)
 * 4. x-real-ip
 * 5. "unknown"
 *
 * SECURITY NOTE: Proxy headers like x-forwarded-for can be spoofed when not
 * stripped/overwritten by a trusted edge proxy. For security-sensitive endpoints
 * (e.g., webhooks), validate cryptographic signatures directly instead of relying
 * on this helper.
 */
export function getClientIp(c: HonoContext<Context>): string {
  for (const headerName of IP_HEADERS) {
    const ip = extractFirstIp(c.req.header(headerName));
    if (ip) {
      return ip;
    }
  }

  return "unknown";
}
