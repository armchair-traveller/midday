import { describe, expect, it } from "bun:test";
import {
  buildPoolConfig,
  resolveDatabaseSsl,
  resolveDatabaseUrl,
} from "./client-config";

describe("packages/db client config", () => {
  describe("resolveDatabaseUrl", () => {
    it("prefers DATABASE_PRIMARY_URL over DATABASE_URL", () => {
      const url = resolveDatabaseUrl({
        DATABASE_PRIMARY_URL:
          "postgresql://user:pass@primary.example.com:5432/db",
        DATABASE_URL: "postgresql://user:pass@fallback.example.com:5432/db",
      });
      expect(url).toBe("postgresql://user:pass@primary.example.com:5432/db");
    });

    it("falls back to DATABASE_URL when DATABASE_PRIMARY_URL is absent", () => {
      const url = resolveDatabaseUrl({
        DATABASE_URL: "postgresql://user:pass@db.supabase.co:6543/postgres",
      });
      expect(url).toBe("postgresql://user:pass@db.supabase.co:6543/postgres");
    });

    it("throws a clear error when neither variable is set", () => {
      expect(() => resolveDatabaseUrl({})).toThrow(
        "Missing database connection string",
      );
      expect(() =>
        resolveDatabaseUrl({ DATABASE_URL: "   ", DATABASE_PRIMARY_URL: "" }),
      ).toThrow("Missing database connection string");
    });
  });

  describe("resolveDatabaseSsl", () => {
    it("enables TLS for hosted Supabase even in development", () => {
      expect(
        resolveDatabaseSsl(
          "postgresql://postgres:pass@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
          { NODE_ENV: "development" },
        ),
      ).toEqual({ rejectUnauthorized: false });
    });

    it("disables TLS for localhost by default", () => {
      expect(
        resolveDatabaseSsl("postgresql://postgres:postgres@localhost:5432/db", {
          NODE_ENV: "production",
        }),
      ).toBe(false);
      expect(
        resolveDatabaseSsl(
          "postgresql://postgres:postgres@127.0.0.1:5432/db",
          {},
        ),
      ).toBe(false);
    });

    it("respects sslmode query parameter", () => {
      expect(
        resolveDatabaseSsl(
          "postgresql://user:pass@db.supabase.co:5432/postgres?sslmode=disable",
          {},
        ),
      ).toBe(false);
      expect(
        resolveDatabaseSsl(
          "postgresql://postgres:postgres@localhost:5432/db?sslmode=require",
          {},
        ),
      ).toEqual({ rejectUnauthorized: false });
      expect(
        resolveDatabaseSsl(
          "postgresql://user:pass@db.supabase.co:5432/postgres?sslmode=verify-full",
          {},
        ),
      ).toEqual({ rejectUnauthorized: true });
    });

    it("respects explicit DATABASE_SSL env override", () => {
      expect(
        resolveDatabaseSsl(
          "postgresql://user:pass@db.supabase.co:5432/postgres",
          { DATABASE_SSL: "false" },
        ),
      ).toBe(false);
      expect(
        resolveDatabaseSsl("postgresql://postgres:postgres@localhost:5432/db", {
          DATABASE_SSL: "true",
        }),
      ).toEqual({ rejectUnauthorized: false });
      expect(
        resolveDatabaseSsl("postgresql://postgres:postgres@localhost:5432/db", {
          DATABASE_SSL: "verify-full",
        }),
      ).toEqual({ rejectUnauthorized: true });
    });
  });

  describe("buildPoolConfig", () => {
    it("applies serverless-friendly pool defaults", () => {
      const config = buildPoolConfig({
        DATABASE_URL:
          "postgresql://postgres:pass@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
      });

      expect(config.min).toBe(0);
      expect(config.max).toBe(5);
      expect(config.idleTimeoutMillis).toBe(20_000);
      expect(config.allowExitOnIdle).toBe(true);
      expect(config.ssl).toEqual({ rejectUnauthorized: false });
    });
  });
});
