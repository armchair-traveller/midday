import { describe, expect, it } from "bun:test";
import {
  getAllowedLogoHosts,
  isAllowedLogoUrl,
  isPrivateOrMetadataHost,
  isValidLogoUrl,
} from "./logo";

describe("invoice logo URL validation", () => {
  const baseEnv = {
    NODE_ENV: "production",
    NEXT_PUBLIC_SUPABASE_URL: "https://myproj.supabase.co",
    NEXT_PUBLIC_URL: "https://finance.example.com",
  };

  it("allows configured Supabase Storage, app host, and img.logo.dev", () => {
    expect(
      isAllowedLogoUrl(
        "https://myproj.supabase.co/storage/v1/object/public/avatars/team-1/invoice/logo.png",
        baseEnv,
      ),
    ).toBe(true);
    expect(
      isAllowedLogoUrl("https://finance.example.com/email/logo.png", baseEnv),
    ).toBe(true);
    expect(isAllowedLogoUrl("https://img.logo.dev/acme.com", baseEnv)).toBe(
      true,
    );
  });

  it("supports SUPABASE_URL and VERCEL_URL env vars", () => {
    const hosts = getAllowedLogoHosts({
      SUPABASE_URL: "https://altproj.supabase.co",
      VERCEL_URL: "personal-midday.vercel.app",
    });

    expect(hosts.has("altproj.supabase.co")).toBe(true);
    expect(hosts.has("personal-midday.vercel.app")).toBe(true);
    expect(hosts.has("img.logo.dev")).toBe(true);
  });

  it("rejects arbitrary external domains and legacy midday.ai domains", () => {
    expect(isAllowedLogoUrl("https://evil.example.org/logo.png", baseEnv)).toBe(
      false,
    );
    expect(isAllowedLogoUrl("https://cdn.midday.ai/logo.png", baseEnv)).toBe(
      false,
    );
  });

  it("enforces HTTPS in production and rejects non-HTTP(S) protocols", () => {
    expect(
      isAllowedLogoUrl(
        "http://myproj.supabase.co/storage/v1/object/public/avatars/logo.png",
        baseEnv,
      ),
    ).toBe(false);
    expect(
      isAllowedLogoUrl(
        "http://myproj.supabase.co/storage/v1/object/public/avatars/logo.png",
        { ...baseEnv, NODE_ENV: "development" },
      ),
    ).toBe(true);
    expect(isAllowedLogoUrl("file:///etc/passwd", baseEnv)).toBe(false);
    expect(isAllowedLogoUrl("data:image/png;base64,AAAA", baseEnv)).toBe(false);
  });

  it("blocks private IPs, localhost, and cloud metadata hosts even if put in env", () => {
    const blockedHosts = [
      "localhost",
      "127.0.0.1",
      "0.0.0.0",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "metadata.google.internal",
      "service.local",
      "[::1]",
      "[fe80::1]",
      "[fd00::1]",
    ];

    for (const host of blockedHosts) {
      expect(isPrivateOrMetadataHost(host)).toBe(true);
      expect(
        isAllowedLogoUrl(`https://${host}/logo.png`, {
          NODE_ENV: "development",
          NEXT_PUBLIC_SUPABASE_URL: `https://${host}`,
        }),
      ).toBe(false);
    }
  });

  it("isValidLogoUrl validates HEAD response and blocks redirects to disallowed hosts", async () => {
    const okFetch = (async () =>
      new Response(null, { status: 200 })) as unknown as typeof fetch;
    expect(
      await isValidLogoUrl(
        "https://myproj.supabase.co/storage/v1/object/public/avatars/logo.png",
        { env: baseEnv, fetchImpl: okFetch },
      ),
    ).toBe(true);

    const notFoundFetch = (async () =>
      new Response(null, { status: 404 })) as unknown as typeof fetch;
    expect(
      await isValidLogoUrl(
        "https://myproj.supabase.co/storage/v1/object/public/avatars/missing.png",
        { env: baseEnv, fetchImpl: notFoundFetch },
      ),
    ).toBe(false);

    const ssrfRedirectFetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      })) as unknown as typeof fetch;
    expect(
      await isValidLogoUrl(
        "https://myproj.supabase.co/storage/v1/object/public/avatars/redirect.png",
        { env: baseEnv, fetchImpl: ssrfRedirectFetch },
      ),
    ).toBe(false);
  });
});
