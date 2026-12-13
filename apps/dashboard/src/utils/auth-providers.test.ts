import { describe, expect, test } from "bun:test";
import {
  type FetchLike,
  getEnabledAuthProviders,
  parseEnabledAuthProviders,
  resolveLoginLayout,
} from "./auth-providers";

describe("parseEnabledAuthProviders", () => {
  test("parses realistic Supabase /auth/v1/settings payload with only email enabled", () => {
    const payload = {
      external: {
        anonymous_users: false,
        apple: false,
        azure: false,
        discord: false,
        email: true,
        github: false,
        google: false,
        phone: false,
      },
      disable_signup: true,
      mailer_autoconfirm: false,
    };

    expect(parseEnabledAuthProviders(payload)).toEqual({
      email: true,
      oauth: [],
    });
  });

  test("extracts enabled supported OAuth providers and ignores unsupported ones", () => {
    const payload = {
      external: {
        email: true,
        google: true,
        github: true,
        apple: false,
        azure: false,
        discord: true,
        slack: true,
        bitbucket: true,
      },
    };

    expect(parseEnabledAuthProviders(payload)).toEqual({
      email: true,
      oauth: ["google", "github"],
    });
  });

  test("parses all 4 supported OAuth providers and respects email=false", () => {
    const payload = {
      external: {
        email: false,
        google: true,
        github: true,
        apple: true,
        azure: true,
      },
    };

    expect(parseEnabledAuthProviders(payload)).toEqual({
      email: false,
      oauth: ["google", "github", "apple", "azure"],
    });
  });

  test("requires strict boolean true for OAuth providers", () => {
    const payload = {
      external: {
        email: "yes",
        google: "true",
        github: 1,
        apple: {},
        azure: true,
      },
    };

    expect(parseEnabledAuthProviders(payload)).toEqual({
      email: true,
      oauth: ["azure"],
    });
  });

  test("fails safe to email-only on missing, null, or malformed payloads", () => {
    for (const invalid of [
      null,
      undefined,
      "ok",
      42,
      [],
      {},
      { external: null },
      { external: [] },
      { external: "invalid" },
    ]) {
      expect(parseEnabledAuthProviders(invalid)).toEqual({
        email: true,
        oauth: [],
      });
    }
  });
});

describe("getEnabledAuthProviders", () => {
  test("fetches /auth/v1/settings with apikey header and 60s Next revalidate", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const mockFetch: FetchLike = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          external: {
            email: true,
            google: true,
            github: false,
            apple: true,
            azure: false,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const result = await getEnabledAuthProviders({
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co///",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key",
      },
      fetchFn: mockFetch,
    });

    expect(capturedUrl).toBe("https://example.supabase.co/auth/v1/settings");
    expect(capturedInit?.method).toBe("GET");
    expect(capturedInit?.headers).toEqual({
      apikey: "sb_publishable_test_key",
      Accept: "application/json",
    });
    expect(
      (capturedInit as RequestInit & { next?: { revalidate?: number } })?.next,
    ).toEqual({ revalidate: 60 });
    expect(result).toEqual({
      email: true,
      oauth: ["google", "apple"],
    });
  });

  test("falls back to NEXT_PUBLIC_SUPABASE_ANON_KEY when publishable key is unset", async () => {
    let seenKey: string | undefined;

    const mockFetch: FetchLike = async (_input, init) => {
      seenKey = (init?.headers as Record<string, string>)?.apikey;
      return new Response(
        JSON.stringify({ external: { email: true, github: true } }),
        { status: 200 },
      );
    };

    const result = await getEnabledAuthProviders({
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon_test_key",
      },
      fetchFn: mockFetch,
    });

    expect(seenKey).toBe("anon_test_key");
    expect(result).toEqual({ email: true, oauth: ["github"] });
  });

  test("returns fail-safe email-only when env vars are missing or URL is invalid", async () => {
    let called = false;
    const mockFetch: FetchLike = async () => {
      called = true;
      return new Response("{}", { status: 200 });
    };

    expect(
      await getEnabledAuthProviders({ env: {}, fetchFn: mockFetch }),
    ).toEqual({ email: true, oauth: [] });

    expect(
      await getEnabledAuthProviders({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
        },
        fetchFn: mockFetch,
      }),
    ).toEqual({ email: true, oauth: [] });

    expect(
      await getEnabledAuthProviders({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: "not-a-valid-url",
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "key",
        },
        fetchFn: mockFetch,
      }),
    ).toEqual({ email: true, oauth: [] });

    expect(
      await getEnabledAuthProviders({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: "ftp://example.supabase.co",
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "key",
        },
        fetchFn: mockFetch,
      }),
    ).toEqual({ email: true, oauth: [] });

    expect(called).toBe(false);
  });

  test("returns fail-safe email-only on non-200 HTTP response", async () => {
    const mockFetch: FetchLike = async () =>
      new Response("Unauthorized", { status: 401 });

    expect(
      await getEnabledAuthProviders({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "key",
        },
        fetchFn: mockFetch,
      }),
    ).toEqual({ email: true, oauth: [] });
  });

  test("returns fail-safe email-only on invalid JSON body", async () => {
    const mockFetch: FetchLike = async () =>
      new Response("<html>bad gateway</html>", {
        status: 200,
      });

    expect(
      await getEnabledAuthProviders({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "key",
        },
        fetchFn: mockFetch,
      }),
    ).toEqual({ email: true, oauth: [] });
  });

  test("returns fail-safe email-only on network failure", async () => {
    const mockFetch: FetchLike = async () => {
      throw new Error("ECONNREFUSED");
    };

    expect(
      await getEnabledAuthProviders({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "key",
        },
        fetchFn: mockFetch,
      }),
    ).toEqual({ email: true, oauth: [] });
  });

  test("aborts and returns fail-safe email-only on timeout", async () => {
    let aborted = false;

    const mockFetch: FetchLike = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      });

    const result = await getEnabledAuthProviders({
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "key",
      },
      fetchFn: mockFetch,
      timeoutMs: 25,
    });

    expect(aborted).toBe(true);
    expect(result).toEqual({ email: true, oauth: [] });
  });
});

describe("resolveLoginLayout", () => {
  test("renders Email OTP front-and-center with no divider or accordion when no OAuth providers are enabled", () => {
    expect(
      resolveLoginLayout({
        enabled: { email: true, oauth: [] },
        preferred: undefined,
      }),
    ).toEqual({
      primary: ["otp"],
      secondary: [],
      lastUsedProvider: null,
      useAccordion: false,
    });

    // Stale preferred OAuth cookie is ignored when that provider is disabled
    expect(
      resolveLoginLayout({
        enabled: { email: true, oauth: [] },
        preferred: "google",
      }),
    ).toEqual({
      primary: ["otp"],
      secondary: [],
      lastUsedProvider: null,
      useAccordion: false,
    });

    // Even if email is reported false with zero OAuth, never render an empty login page
    expect(
      resolveLoginLayout({
        enabled: { email: false, oauth: [] },
      }),
    ).toEqual({
      primary: ["otp"],
      secondary: [],
      lastUsedProvider: null,
      useAccordion: false,
    });
  });

  test("renders single enabled OAuth alongside Email OTP directly without an accordion", () => {
    expect(
      resolveLoginLayout({
        enabled: { email: true, oauth: ["google"] },
      }),
    ).toEqual({
      primary: ["google"],
      secondary: ["otp"],
      lastUsedProvider: null,
      useAccordion: false,
    });

    expect(
      resolveLoginLayout({
        enabled: { email: true, oauth: ["google"] },
        preferred: "google",
      }),
    ).toEqual({
      primary: ["google"],
      secondary: ["otp"],
      lastUsedProvider: "google",
      useAccordion: false,
    });
  });

  test("omits divider and accordion when OAuth-only has no overflow options", () => {
    expect(
      resolveLoginLayout({
        enabled: { email: false, oauth: ["google"] },
      }),
    ).toEqual({
      primary: ["google"],
      secondary: [],
      lastUsedProvider: null,
      useAccordion: false,
    });

    expect(
      resolveLoginLayout({
        enabled: { email: false, oauth: ["google", "github"] },
      }),
    ).toEqual({
      primary: ["google", "github"],
      secondary: [],
      lastUsedProvider: null,
      useAccordion: false,
    });
  });

  test("puts Email OTP primary when preferred cookie is otp and email is enabled", () => {
    expect(
      resolveLoginLayout({
        enabled: { email: true, oauth: ["google"] },
        preferred: "otp",
      }),
    ).toEqual({
      primary: ["otp"],
      secondary: ["google"],
      lastUsedProvider: null,
      useAccordion: false,
    });

    expect(
      resolveLoginLayout({
        enabled: { email: true, oauth: ["google", "github"] },
        preferred: "otp",
      }),
    ).toEqual({
      primary: ["otp"],
      secondary: ["google", "github"],
      lastUsedProvider: null,
      useAccordion: true,
    });
  });

  test("ignores preferred cookie for disabled provider and falls back to enabled providers", () => {
    expect(
      resolveLoginLayout({
        enabled: { email: true, oauth: ["google", "github"] },
        preferred: "apple",
      }),
    ).toEqual({
      primary: ["google", "github"],
      secondary: ["otp"],
      lastUsedProvider: null,
      useAccordion: false,
    });
  });

  test("respects Apple vs non-Apple ordering and collapses multiple overflow options into accordion", () => {
    const allEnabled = {
      email: true,
      oauth: ["google", "github", "apple", "azure"] as (
        | "google"
        | "github"
        | "apple"
        | "azure"
      )[],
    };

    expect(
      resolveLoginLayout({
        enabled: allEnabled,
        isAppleDevice: true,
      }),
    ).toEqual({
      primary: ["google", "apple"],
      secondary: ["azure", "github", "otp"],
      lastUsedProvider: null,
      useAccordion: true,
    });

    expect(
      resolveLoginLayout({
        enabled: allEnabled,
        isAppleDevice: false,
      }),
    ).toEqual({
      primary: ["google", "azure"],
      secondary: ["apple", "github", "otp"],
      lastUsedProvider: null,
      useAccordion: true,
    });

    expect(
      resolveLoginLayout({
        enabled: allEnabled,
        preferred: "github",
        isAppleDevice: false,
      }),
    ).toEqual({
      primary: ["github"],
      secondary: ["google", "azure", "apple", "otp"],
      lastUsedProvider: "github",
      useAccordion: true,
    });
  });
});
