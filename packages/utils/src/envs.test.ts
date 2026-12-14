import { describe, expect, test } from "bun:test";
import { getApiUrl, getAppUrl, getCdnUrl, getEmailUrl } from "./envs";

function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => void,
) {
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    saved[key] = process.env[key];
    const value = overrides[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    fn();
  } finally {
    for (const key of Object.keys(overrides)) {
      const value = saved[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

function withWindowOrigin(origin: string | undefined, fn: () => void) {
  const globalObj = globalThis as {
    window?: { location?: { origin?: string } };
  };
  const hadWindow = "window" in globalObj;
  const originalWindow = globalObj.window;

  globalObj.window =
    origin === undefined ? { location: {} } : { location: { origin } };

  try {
    fn();
  } finally {
    if (hadWindow) {
      globalObj.window = originalWindow;
    } else {
      delete globalObj.window;
    }
  }
}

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

  test("reads process.env literals directly when no env argument is provided", () => {
    withEnv(
      {
        NEXT_PUBLIC_URL: "https://midday.example.dev///",
        VERCEL_PROJECT_PRODUCTION_URL: "ignored.vercel.app",
        VERCEL_URL: "preview.vercel.app",
      },
      () => {
        expect(getAppUrl()).toBe("https://midday.example.dev");
        expect(getEmailUrl()).toBe("https://midday.example.dev");
        expect(getCdnUrl()).toBe("https://midday.example.dev");
        expect(getApiUrl()).toBe("https://midday.example.dev/api");
      },
    );

    withEnv(
      {
        NEXT_PUBLIC_URL: undefined,
        VERCEL_PROJECT_PRODUCTION_URL: "prod.vercel.app",
        VERCEL_URL: "preview.vercel.app",
      },
      () => {
        expect(getAppUrl()).toBe("https://prod.vercel.app");
      },
    );

    withEnv(
      {
        NEXT_PUBLIC_URL: undefined,
        VERCEL_PROJECT_PRODUCTION_URL: undefined,
        VERCEL_URL: "preview-branch.vercel.app/",
      },
      () => {
        expect(getAppUrl()).toBe("https://preview-branch.vercel.app");
      },
    );
  });

  test("falls back to window.location.origin in browser when env vars are unset", () => {
    withEnv(
      {
        NEXT_PUBLIC_URL: undefined,
        VERCEL_PROJECT_PRODUCTION_URL: undefined,
        VERCEL_URL: undefined,
      },
      () => {
        withWindowOrigin("https://preview.fangjs.dev/", () => {
          expect(getAppUrl()).toBe("https://preview.fangjs.dev");
          // Explicit env override stays deterministic and ignores window.location
          expect(getAppUrl({})).toBe("http://localhost:3000");
        });

        withWindowOrigin("null", () => {
          expect(getAppUrl()).toBe("http://localhost:3000");
        });
      },
    );
  });

  test("prefers NEXT_PUBLIC_URL over window.location.origin to match SSR", () => {
    withEnv(
      {
        NEXT_PUBLIC_URL: "https://midday.fangjs.dev",
        VERCEL_PROJECT_PRODUCTION_URL: undefined,
        VERCEL_URL: undefined,
      },
      () => {
        withWindowOrigin("https://other-origin.example.com", () => {
          expect(getAppUrl()).toBe("https://midday.fangjs.dev");
        });
      },
    );
  });
});
