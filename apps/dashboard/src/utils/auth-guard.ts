import {
  isAllowedOwnerEmail,
  type OwnerAuthEnv,
} from "@midday/utils/owner-auth";

export const SUPPORTED_LOCALES = ["en"] as const;

const PUBLIC_EXACT_PATHS = ["/login", "/verify"] as const;
const PUBLIC_PREFIX_PATHS = [
  "/login/",
  "/i/",
  "/p/",
  "/s/",
  "/r/",
  "/verify/",
  "/api/",
] as const;

const STATIC_ASSET_EXACT_PATHS = [
  "/_next/image",
  "/favicon.ico",
  "/appicon.png",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.json",
] as const;

const STATIC_ASSET_PREFIX_PATHS = [
  "/assets/",
  "/email/",
  "/images/",
  "/_next/static/",
  "/_next/image/",
] as const;

const ROOT_STATIC_ASSET_PATTERN =
  /^\/[^/]+\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf|json|xml|txt)$/i;

/**
 * Strips a leading supported locale segment (e.g. `/en/i/tok` -> `/i/tok`,
 * `/en` -> `/`) while leaving non-locale paths (e.g. `/i/tok`, `/login`) intact.
 */
export function stripLocaleFromPathname(
  pathname: string,
  locales: readonly string[] = SUPPORTED_LOCALES,
): string {
  const normalized = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const segments = normalized.split("/");
  const firstSegment = segments[1];

  if (firstSegment && locales.includes(firstSegment)) {
    const rest = normalized.slice(firstSegment.length + 1);
    return rest.length > 0 ? rest : "/";
  }

  return normalized;
}

/**
 * Returns true if the pathname targets a static public asset (files under
 * `public/assets`, `public/email`, `public/images`, root-level static files,
 * or Next.js static bundles) that must be served directly without auth redirects.
 */
export function isStaticAssetPath(
  pathname: string,
  locales: readonly string[] = SUPPORTED_LOCALES,
): boolean {
  const stripped = stripLocaleFromPathname(pathname, locales);

  if ((STATIC_ASSET_EXACT_PATHS as readonly string[]).includes(stripped)) {
    return true;
  }

  if (STATIC_ASSET_PREFIX_PATHS.some((prefix) => stripped.startsWith(prefix))) {
    return true;
  }

  return ROOT_STATIC_ASSET_PATTERN.test(stripped);
}

/**
 * Returns true if the pathname is intentionally public and should bypass
 * owner-only authentication enforcement.
 */
export function isPublicPath(
  pathname: string,
  locales: readonly string[] = SUPPORTED_LOCALES,
): boolean {
  const stripped = stripLocaleFromPathname(pathname, locales);

  if (isStaticAssetPath(stripped, locales)) {
    return true;
  }

  if (stripped === "/api") {
    return true;
  }

  if ((PUBLIC_EXACT_PATHS as readonly string[]).includes(stripped)) {
    return true;
  }

  return PUBLIC_PREFIX_PATHS.some((prefix) => stripped.startsWith(prefix));
}

export type ProxyAccessDecision =
  | { action: "allow"; pathname: string }
  | { action: "redirect_login"; pathname: string }
  | { action: "reject_unauthorized"; pathname: string };

/**
 * Pure fail-closed access evaluator for Next.js proxy middleware.
 *
 * - Public paths (`/login`, `/i/*`, `/p/*`, `/s/*`, `/r/*`, `/verify`, `/api/*`)
 *   are always allowed through without forcing an auth redirect.
 * - Protected paths require both an authenticated session AND a verified
 *   top-level JWT email matching the fail-closed owner allowlist.
 */
export function evaluateProxyAccess(params: {
  pathname: string;
  isAuthenticated: boolean;
  email: string | null | undefined;
  env?: OwnerAuthEnv;
  locales?: readonly string[];
}): ProxyAccessDecision {
  const stripped = stripLocaleFromPathname(params.pathname, params.locales);

  if (isPublicPath(stripped, params.locales)) {
    return { action: "allow", pathname: stripped };
  }

  if (!params.isAuthenticated) {
    return { action: "redirect_login", pathname: stripped };
  }

  if (!isAllowedOwnerEmail(params.email, params.env)) {
    return { action: "reject_unauthorized", pathname: stripped };
  }

  return { action: "allow", pathname: stripped };
}
