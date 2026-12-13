import { getAppUrl } from "@midday/utils/envs";

export function getUrl() {
  return getAppUrl();
}

export function getApiBaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }

  return "/api";
}

export function buildApiUrl(
  path: string,
  params?: Record<string, string | null | undefined>,
  env: Record<string, string | undefined> = process.env,
): string {
  const base = getApiBaseUrl(env);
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
