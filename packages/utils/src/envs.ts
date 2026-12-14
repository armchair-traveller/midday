export type EnvLike = Record<string, string | undefined>;

const DEFAULT_LOCAL_URL = "http://localhost:3000";

function normalizeOrigin(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const withProtocol =
    trimmed.startsWith("http://") || trimmed.startsWith("https://")
      ? trimmed
      : `https://${trimmed}`;

  return withProtocol.replace(/\/+$/, "");
}

function getBrowserOrigin(): string | undefined {
  const maybeWindow = (
    globalThis as { window?: { location?: { origin?: string } } }
  ).window;
  if (!maybeWindow) {
    return undefined;
  }

  const origin = maybeWindow.location?.origin?.trim();
  if (!origin || origin === "null") {
    return undefined;
  }

  return origin;
}

/**
 * Resolves the canonical application origin from already-read environment
 * values. Exported so Next.js / Turbopack client callers can pass statically
 * inlined `process.env.NEXT_PUBLIC_URL` literals directly.
 */
export function resolveAppUrl(
  publicUrl: string | undefined,
  options?: {
    vercelProductionUrl?: string;
    vercelUrl?: string;
    allowBrowserOrigin?: boolean;
  },
): string {
  const candidate =
    publicUrl?.trim() ||
    options?.vercelProductionUrl?.trim() ||
    options?.vercelUrl?.trim();

  if (candidate) {
    return normalizeOrigin(candidate);
  }

  if (options?.allowBrowserOrigin) {
    const browserOrigin = getBrowserOrigin();
    if (browserOrigin) {
      return normalizeOrigin(browserOrigin);
    }
  }

  return DEFAULT_LOCAL_URL;
}

/**
 * Resolves the canonical application origin.
 * Precedence: NEXT_PUBLIC_URL -> VERCEL_PROJECT_PRODUCTION_URL -> VERCEL_URL -> window.location.origin (browser fallback) -> http://localhost:3000
 */
export function getAppUrl(env?: EnvLike): string {
  if (env !== undefined) {
    return resolveAppUrl(env.NEXT_PUBLIC_URL, {
      vercelProductionUrl: env.VERCEL_PROJECT_PRODUCTION_URL,
      vercelUrl: env.VERCEL_URL,
    });
  }

  // Direct literal `process.env.NEXT_PUBLIC_URL` access is required so
  // Next.js / Turbopack statically inlines it into client bundles.
  const publicUrl = process.env.NEXT_PUBLIC_URL?.trim();
  if (publicUrl) {
    return normalizeOrigin(publicUrl);
  }

  const vercelProductionUrl =
    typeof process !== "undefined"
      ? process.env?.VERCEL_PROJECT_PRODUCTION_URL
      : undefined;
  const vercelUrl =
    typeof process !== "undefined" ? process.env?.VERCEL_URL : undefined;

  return resolveAppUrl(undefined, {
    vercelProductionUrl,
    vercelUrl,
    allowBrowserOrigin: true,
  });
}

export function getEmailUrl(env?: EnvLike): string {
  return getAppUrl(env);
}

export function getCdnUrl(env?: EnvLike): string {
  return getAppUrl(env);
}

export function getApiUrl(env?: EnvLike): string {
  return `${getAppUrl(env)}/api`;
}
