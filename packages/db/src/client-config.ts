import type { PoolConfig } from "pg";

const LOCALHOST_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "0.0.0.0",
]);

export type DatabaseSslConfig = false | { rejectUnauthorized: boolean };

/**
 * Resolve the primary Postgres connection string.
 * Supports DATABASE_PRIMARY_URL and DATABASE_URL; fails clearly if neither is set.
 */
export function resolveDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const url = env.DATABASE_PRIMARY_URL?.trim() || env.DATABASE_URL?.trim();

  if (!url) {
    throw new Error(
      "Missing database connection string. Set DATABASE_URL or DATABASE_PRIMARY_URL.",
    );
  }

  return url;
}

/**
 * Derive pg Pool `ssl` config from explicit env override, URL `sslmode`, and host.
 *
 * - Remote hosts (including hosted Supabase in NODE_ENV=development) default to TLS
 *   unless explicitly disabled via `sslmode=disable` or `DATABASE_SSL=false`.
 * - Localhost hosts default to no TLS unless `sslmode=require|verify-ca|verify-full`
 *   or `DATABASE_SSL=true|verify-full`.
 */
export function resolveDatabaseSsl(
  connectionString: string,
  env: Record<string, string | undefined> = process.env,
): DatabaseSslConfig {
  const sslEnv = env.DATABASE_SSL?.trim().toLowerCase();
  if (sslEnv === "false" || sslEnv === "0" || sslEnv === "disable") {
    return false;
  }
  if (sslEnv === "verify-full" || sslEnv === "strict") {
    return { rejectUnauthorized: true };
  }
  if (sslEnv === "true" || sslEnv === "1" || sslEnv === "require") {
    return { rejectUnauthorized: false };
  }

  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get("sslmode")?.trim().toLowerCase();

    if (sslMode === "disable") {
      return false;
    }
    if (sslMode === "verify-ca" || sslMode === "verify-full") {
      return { rejectUnauthorized: true };
    }
    if (
      sslMode === "require" ||
      sslMode === "prefer" ||
      sslMode === "allow" ||
      sslMode === "no-verify"
    ) {
      return { rejectUnauthorized: false };
    }

    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || LOCALHOST_HOSTS.has(hostname)) {
      return false;
    }

    return { rejectUnauthorized: false };
  } catch {
    return { rejectUnauthorized: false };
  }
}

export function buildPoolConfig(
  env: Record<string, string | undefined> = process.env,
): PoolConfig {
  const connectionString = resolveDatabaseUrl(env);
  const ssl = resolveDatabaseSsl(connectionString, env);

  return {
    connectionString,
    max: 5,
    min: 0,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 5_000,
    allowExitOnIdle: true,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    ssl,
  };
}
