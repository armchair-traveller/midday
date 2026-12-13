import { describe, expect, test } from "bun:test";
import { config as proxyConfig } from "../proxy";
import {
  evaluateProxyAccess,
  isPublicPath,
  isStaticAssetPath,
  stripLocaleFromPathname,
} from "./auth-guard";
import { buildApiUrl, getApiBaseUrl } from "./environment";
import { getSupabaseResumableUploadEndpoint } from "./upload";

describe("stripLocaleFromPathname", () => {
  test("strips configured locale prefix", () => {
    expect(stripLocaleFromPathname("/en")).toBe("/");
    expect(stripLocaleFromPathname("/en/")).toBe("/");
    expect(stripLocaleFromPathname("/en/invoices")).toBe("/invoices");
    expect(stripLocaleFromPathname("/en/i/token-123")).toBe("/i/token-123");
    expect(stripLocaleFromPathname("/en/login")).toBe("/login");
  });

  test("preserves non-locale paths without stripping first segment", () => {
    expect(stripLocaleFromPathname("/")).toBe("/");
    expect(stripLocaleFromPathname("/login")).toBe("/login");
    expect(stripLocaleFromPathname("/i/token-123")).toBe("/i/token-123");
    expect(stripLocaleFromPathname("/p/portal-abc")).toBe("/p/portal-abc");
    expect(stripLocaleFromPathname("/invoices")).toBe("/invoices");
  });
});

describe("isPublicPath", () => {
  test("allows public routes with or without locale prefix", () => {
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/en/login")).toBe(true);
    expect(isPublicPath("/i/abc123")).toBe(true);
    expect(isPublicPath("/en/i/abc123")).toBe(true);
    expect(isPublicPath("/p/portal-1")).toBe(true);
    expect(isPublicPath("/en/p/portal-1")).toBe(true);
    expect(isPublicPath("/s/short-1")).toBe(true);
    expect(isPublicPath("/r/report-1")).toBe(true);
    expect(isPublicPath("/verify")).toBe(true);
    expect(isPublicPath("/api/health")).toBe(true);
    expect(isPublicPath("/api/cron/invoices")).toBe(true);
  });

  test("allows static public assets directly without auth redirects", () => {
    const staticAssets = [
      "/assets/bg-login.jpg",
      "/assets/bg-login-dark.jpg",
      "/assets/setup-animation.json",
      "/email/logo.png",
      "/email/signature-dark.png",
      "/images/iphone-17-pro-silver.svg",
      "/images/chat-lock-wallpaper.jpg",
      "/appicon.png",
      "/favicon.ico",
      "/robots.txt",
      "/sitemap.xml",
      "/manifest.json",
      "/_next/static/chunks/app.js",
      "/_next/image",
    ];

    for (const path of staticAssets) {
      expect(isStaticAssetPath(path)).toBe(true);
      expect(isPublicPath(path)).toBe(true);
    }
  });

  test("does not bypass protected routes or spoofed nested segments", () => {
    expect(isPublicPath("/")).toBe(false);
    expect(isPublicPath("/en")).toBe(false);
    expect(isPublicPath("/invoices")).toBe(false);
    expect(isPublicPath("/en/invoices")).toBe(false);
    expect(isPublicPath("/settings/accounts")).toBe(false);
    expect(isPublicPath("/settings/i/spoof")).toBe(false);
    expect(isPublicPath("/settings/p/spoof")).toBe(false);
    expect(isPublicPath("/settings/assets/bg-login.jpg")).toBe(false);
    expect(isPublicPath("/settings/spoof.json")).toBe(false);
    expect(isPublicPath("/assets-overview")).toBe(false);
    expect(isPublicPath("/email-settings")).toBe(false);
    expect(isPublicPath("/images-gallery")).toBe(false);
    expect(isPublicPath("/api-keys")).toBe(false);
    expect(isPublicPath("/onboarding")).toBe(false);
  });
});

describe("proxy config.matcher static asset exclusions", () => {
  const [matcher] = proxyConfig.matcher;
  if (!matcher) {
    throw new Error(
      "Expected proxy config.matcher to define a matcher pattern",
    );
  }
  const matcherRegex = new RegExp(`^${matcher}$`);

  test("bypasses static public directories, root assets, Next internals, and API routes", () => {
    const bypassedPaths = [
      "/assets/bg-login.jpg",
      "/assets/bg-login-dark.jpg",
      "/assets/setup-animation.json",
      "/email/logo.png",
      "/email/logo-footer.png",
      "/images/iphone-17-pro-silver.svg",
      "/images/chat-receipt-hemkop.png",
      "/appicon.png",
      "/favicon.ico",
      "/robots.txt",
      "/sitemap.xml",
      "/manifest.json",
      "/fonts/hedvig.woff2",
      "/api",
      "/api/health",
      "/api/openapi",
      "/_next/static/chunks/main.js",
      "/_next/image",
    ];

    for (const path of bypassedPaths) {
      expect(matcherRegex.test(path)).toBe(false);
    }
  });

  test("still runs proxy on app routes, login, public token routes, and similar prefixes", () => {
    const matchedPaths = [
      "/",
      "/en",
      "/login",
      "/en/login",
      "/invoices",
      "/en/invoices",
      "/settings/accounts",
      "/settings/assets/spoof",
      "/en/i/invalid-token",
      "/api-keys",
      "/assets-overview",
      "/email-settings",
      "/images-gallery",
    ];

    for (const path of matchedPaths) {
      expect(matcherRegex.test(path)).toBe(true);
    }
  });
});

describe("evaluateProxyAccess (fail-closed single-owner auth)", () => {
  const ownerEnv = {
    ALLOWED_OWNER_EMAILS: "owner@example.com, alt@example.com",
  };

  test("bypasses auth for public invoice/portal/login paths", () => {
    expect(
      evaluateProxyAccess({
        pathname: "/i/invoice-jwt-token",
        isAuthenticated: false,
        email: undefined,
        env: {},
      }),
    ).toEqual({ action: "allow", pathname: "/i/invoice-jwt-token" });

    expect(
      evaluateProxyAccess({
        pathname: "/en/i/invoice-jwt-token",
        isAuthenticated: false,
        email: undefined,
        env: ownerEnv,
      }),
    ).toEqual({ action: "allow", pathname: "/i/invoice-jwt-token" });

    expect(
      evaluateProxyAccess({
        pathname: "/login",
        isAuthenticated: true,
        email: "stranger@example.com",
        env: ownerEnv,
      }),
    ).toEqual({ action: "allow", pathname: "/login" });

    expect(
      evaluateProxyAccess({
        pathname: "/assets/bg-login.jpg",
        isAuthenticated: false,
        email: undefined,
        env: ownerEnv,
      }),
    ).toEqual({ action: "allow", pathname: "/assets/bg-login.jpg" });

    expect(
      evaluateProxyAccess({
        pathname: "/email/logo.png",
        isAuthenticated: false,
        email: undefined,
        env: ownerEnv,
      }),
    ).toEqual({ action: "allow", pathname: "/email/logo.png" });
  });

  test("redirects unauthenticated requests on protected paths to login", () => {
    expect(
      evaluateProxyAccess({
        pathname: "/en/invoices",
        isAuthenticated: false,
        email: undefined,
        env: ownerEnv,
      }),
    ).toEqual({ action: "redirect_login", pathname: "/invoices" });
  });

  test("fails closed when allowlist env is empty even for authenticated users", () => {
    expect(
      evaluateProxyAccess({
        pathname: "/invoices",
        isAuthenticated: true,
        email: "owner@example.com",
        env: {},
      }),
    ).toEqual({ action: "reject_unauthorized", pathname: "/invoices" });
  });

  test("rejects authenticated non-owner emails on protected paths", () => {
    expect(
      evaluateProxyAccess({
        pathname: "/settings",
        isAuthenticated: true,
        email: "stranger@example.com",
        env: ownerEnv,
      }),
    ).toEqual({ action: "reject_unauthorized", pathname: "/settings" });

    expect(
      evaluateProxyAccess({
        pathname: "/",
        isAuthenticated: true,
        email: null,
        env: ownerEnv,
      }),
    ).toEqual({ action: "reject_unauthorized", pathname: "/" });
  });

  test("allows allowlisted owner emails case-insensitively", () => {
    expect(
      evaluateProxyAccess({
        pathname: "/en/invoices",
        isAuthenticated: true,
        email: "OWNER@example.com",
        env: ownerEnv,
      }),
    ).toEqual({ action: "allow", pathname: "/invoices" });

    expect(
      evaluateProxyAccess({
        pathname: "/",
        isAuthenticated: true,
        email: "alt@example.com",
        env: ownerEnv,
      }),
    ).toEqual({ action: "allow", pathname: "/" });
  });
});

describe("same-origin API URL helpers", () => {
  test("defaults to same-origin /api when NEXT_PUBLIC_API_URL is unset", () => {
    expect(getApiBaseUrl({})).toBe("/api");
    expect(buildApiUrl("/trpc", undefined, {})).toBe("/api/trpc");
    expect(
      buildApiUrl(
        "/files/download/invoice",
        { id: "inv-1", fk: "key-1", type: undefined },
        {},
      ),
    ).toBe("/api/files/download/invoice?id=inv-1&fk=key-1");
  });

  test("honors explicit NEXT_PUBLIC_API_URL override and strips trailing slashes", () => {
    const env = { NEXT_PUBLIC_API_URL: "https://api.example.com///" };
    expect(getApiBaseUrl(env)).toBe("https://api.example.com");
    expect(buildApiUrl("/chat", undefined, env)).toBe(
      "https://api.example.com/chat",
    );
  });
});

describe("getSupabaseResumableUploadEndpoint", () => {
  test("derives TUS endpoint from NEXT_PUBLIC_SUPABASE_URL first", () => {
    expect(
      getSupabaseResumableUploadEndpoint({
        NEXT_PUBLIC_SUPABASE_URL: "https://abc123.supabase.co/",
        NEXT_PUBLIC_SUPABASE_ID: "ignored-id",
      }),
    ).toBe("https://abc123.supabase.co/storage/v1/upload/resumable");
  });

  test("falls back to NEXT_PUBLIC_SUPABASE_ID when URL is unset", () => {
    expect(
      getSupabaseResumableUploadEndpoint({
        NEXT_PUBLIC_SUPABASE_ID: "proj123",
      }),
    ).toBe("https://proj123.supabase.co/storage/v1/upload/resumable");
  });

  test("throws when neither Supabase env variable is configured", () => {
    expect(() => getSupabaseResumableUploadEndpoint({})).toThrow();
  });
});
