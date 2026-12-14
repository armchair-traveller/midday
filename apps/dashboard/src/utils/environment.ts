import { resolveAppUrl } from "@midday/utils/envs";

export function getUrl(): string {
  // Direct literal `process.env.NEXT_PUBLIC_URL` access ensures Next.js /
  // Turbopack statically inlines the value into dashboard client bundles.
  const publicUrl = process.env.NEXT_PUBLIC_URL;
  if (publicUrl?.trim()) {
    return resolveAppUrl(publicUrl);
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

function normalizeApiBaseUrl(configured: string | undefined): string {
  const trimmed = configured?.trim();
  if (trimmed) {
    return trimmed.replace(/\/+$/, "");
  }

  return "/api";
}

export function getApiBaseUrl(
  env?: Record<string, string | undefined>,
): string {
  if (env !== undefined) {
    return normalizeApiBaseUrl(env.NEXT_PUBLIC_API_URL);
  }

  // Direct literal `process.env.NEXT_PUBLIC_API_URL` access is required so
  // Next.js / Turbopack statically inlines it into client bundles.
  return normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_URL);
}

export function buildApiUrl(
  path: string,
  params?: Record<string, string | null | undefined>,
  env?: Record<string, string | undefined>,
): string {
  const base =
    env !== undefined
      ? normalizeApiBaseUrl(env.NEXT_PUBLIC_API_URL)
      : normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_URL);
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const raw = `${base}${normalizedPath}`;

  if (!params) {
    return raw;
  }

  const [pathname, existingQuery] = raw.split("?");
  const searchParams = new URLSearchParams(existingQuery);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      searchParams.set(key, value);
    }
  }

  const queryString = searchParams.toString();
  return queryString ? `${pathname}?${queryString}` : (pathname ?? raw);
}
