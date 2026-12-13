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

/**
 * Resolves the canonical application origin.
 * Precedence: NEXT_PUBLIC_URL -> VERCEL_PROJECT_PRODUCTION_URL -> VERCEL_URL -> http://localhost:3000
 */
export function getAppUrl(env: EnvLike = process.env): string {
  const candidate =
    env.NEXT_PUBLIC_URL?.trim() ||
    env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ||
    env.VERCEL_URL?.trim();

  if (candidate) {
    return normalizeOrigin(candidate);
  }

  return DEFAULT_LOCAL_URL;
}

export function getEmailUrl(env: EnvLike = process.env): string {
  return getAppUrl(env);
}

export function getCdnUrl(env: EnvLike = process.env): string {
  return getAppUrl(env);
}

export function getApiUrl(env: EnvLike = process.env): string {
  return `${getAppUrl(env)}/api`;
}
