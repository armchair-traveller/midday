import { getAppUrl } from "@midday/utils/envs";

const STATIC_ALLOWED_HOSTS = new Set([
  "img.logo.dev", // Used for customer website logos
]);

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

function extractHostname(value: string | undefined): string | null {
  if (!value?.trim()) return null;

  const trimmed = value.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    return new URL(withProtocol).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Rejects loopback, private RFC1918, link-local / cloud metadata IPs, and internal hostnames
 * to defend against SSRF even if an environment variable is misconfigured.
 */
export function isPrivateOrMetadataHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    !lower ||
    BLOCKED_HOSTNAMES.has(lower) ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".localhost")
  ) {
    return true;
  }

  // IPv4 address check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);

    if (a > 255 || b > 255 || c > 255 || d > 255) {
      return true;
    }

    // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8, 169.254.0.0/16 (AWS/GCP/Azure metadata),
    // 100.64.0.0/10 (CGNAT), 172.16.0.0/12, 192.168.0.0/16
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }

  // IPv6 loopback, unspecified, ULA (fc00::/7), link-local (fe80::/10), IPv4-mapped
  if (lower.includes(":")) {
    if (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe8") ||
      lower.startsWith("fe9") ||
      lower.startsWith("fea") ||
      lower.startsWith("feb") ||
      lower.startsWith("::ffff:")
    ) {
      return true;
    }
  }

  return false;
}

export function getAllowedLogoHosts(
  env?: Record<string, string | undefined>,
): Set<string> {
  const hosts = new Set<string>(STATIC_ALLOWED_HOSTS);

  const candidates =
    env !== undefined
      ? [
          env.NEXT_PUBLIC_SUPABASE_URL,
          env.SUPABASE_URL,
          env.NEXT_PUBLIC_URL,
          env.DASHBOARD_URL,
          env.VERCEL_PROJECT_PRODUCTION_URL,
          env.VERCEL_URL,
        ]
      : [
          process.env.NEXT_PUBLIC_SUPABASE_URL,
          process.env.SUPABASE_URL,
          process.env.NEXT_PUBLIC_URL,
          process.env.DASHBOARD_URL,
          process.env.VERCEL_PROJECT_PRODUCTION_URL,
          process.env.VERCEL_URL,
          getAppUrl(),
        ];

  for (const candidate of candidates) {
    const hostname = extractHostname(candidate);
    if (hostname && !isPrivateOrMetadataHost(hostname)) {
      hosts.add(hostname);
    }
  }

  return hosts;
}

export function isAllowedLogoUrl(
  url: string,
  env?: Record<string, string | undefined>,
): boolean {
  if (!url) return false;

  try {
    const parsed = new URL(url);
    const isProduction =
      (env !== undefined ? env.NODE_ENV : process.env.NODE_ENV) ===
      "production";

    if (parsed.protocol !== "https:") {
      if (isProduction || parsed.protocol !== "http:") {
        return false;
      }
    }

    const hostname = parsed.hostname.toLowerCase();
    if (isPrivateOrMetadataHost(hostname)) {
      return false;
    }

    const allowedHosts = getAllowedLogoHosts(env);
    return allowedHosts.has(hostname);
  } catch {
    return false;
  }
}

export async function isValidLogoUrl(
  url: string,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  },
): Promise<boolean> {
  if (!isAllowedLogoUrl(url, options?.env)) {
    return false;
  }

  const fetchFn = options?.fetchImpl ?? fetch;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetchFn(url, {
        method: "HEAD",
        redirect: "manual",
        signal: controller.signal,
      });

      // Follow at most one redirect only if the redirect target is also allowed
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) return false;

        const redirectUrl = new URL(location, url).toString();
        if (!isAllowedLogoUrl(redirectUrl, options?.env)) {
          return false;
        }

        const redirectedResponse = await fetchFn(redirectUrl, {
          method: "HEAD",
          redirect: "error",
          signal: controller.signal,
        });
        return redirectedResponse.ok;
      }

      return response.ok;
    } finally {
      clearTimeout(timeoutId);
    }
  } catch {
    return false;
  }
}
