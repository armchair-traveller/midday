import { describe, expect, test } from "bun:test";
import { getApiUrl, getAppUrl, getCdnUrl, getEmailUrl } from "./envs";

describe("envs URL resolution", () => {
  test("falls back to http://localhost:3000 when no URL env vars are set", () => {
    const env = {};
    expect(getAppUrl(env)).toBe("http://localhost:3000");
    expect(getEmailUrl(env)).toBe("http://localhost:3000");
    expect(getCdnUrl(env)).toBe("http://localhost:3000");
    expect(getApiUrl(env)).toBe("http://localhost:3000/api");
  });

  test("never falls back to midday.ai even in production", () => {
    const env = { NODE_ENV: "production" };
    expect(getAppUrl(env)).toBe("http://localhost:3000");
    expect(getAppUrl(env)).not.toContain("midday.ai");
    expect(getEmailUrl(env)).not.toContain("midday.ai");
    expect(getCdnUrl(env)).not.toContain("midday.ai");
    expect(getApiUrl(env)).not.toContain("midday.ai");
  });

  test("prefers NEXT_PUBLIC_URL over Vercel env vars and strips trailing slash", () => {
    const env = {
      NEXT_PUBLIC_URL: "https://finance.example.com///",
      VERCEL_PROJECT_PRODUCTION_URL: "prod.vercel.app",
      VERCEL_URL: "preview-123.vercel.app",
    };

    expect(getAppUrl(env)).toBe("https://finance.example.com");
    expect(getEmailUrl(env)).toBe("https://finance.example.com");
    expect(getCdnUrl(env)).toBe("https://finance.example.com");
    expect(getApiUrl(env)).toBe("https://finance.example.com/api");
  });

  test("falls back to VERCEL_PROJECT_PRODUCTION_URL with https:// prefix", () => {
    const env = {
      NEXT_PUBLIC_URL: "   ",
      VERCEL_PROJECT_PRODUCTION_URL: "personal-midday.vercel.app",
      VERCEL_URL: "personal-midday-git-branch.vercel.app",
    };

    expect(getAppUrl(env)).toBe("https://personal-midday.vercel.app");
    expect(getApiUrl(env)).toBe("https://personal-midday.vercel.app/api");
  });

  test("falls back to VERCEL_URL with https:// prefix when production URL is absent", () => {
    const env = {
      VERCEL_URL: "personal-midday-preview.vercel.app/",
    };

    expect(getAppUrl(env)).toBe("https://personal-midday-preview.vercel.app");
    expect(getEmailUrl(env)).toBe("https://personal-midday-preview.vercel.app");
    expect(getCdnUrl(env)).toBe("https://personal-midday-preview.vercel.app");
    expect(getApiUrl(env)).toBe(
      "https://personal-midday-preview.vercel.app/api",
    );
  });

  test("preserves http:// protocol for local origins", () => {
    const env = {
      NEXT_PUBLIC_URL: "http://localhost:3001/",
    };

    expect(getAppUrl(env)).toBe("http://localhost:3001");
    expect(getApiUrl(env)).toBe("http://localhost:3001/api");
  });
});
