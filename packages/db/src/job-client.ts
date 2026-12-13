import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import {
  type Database,
  resolveDatabaseSsl,
  resolveDatabaseUrl,
} from "./client";
import * as schema from "./schema";

/**
 * Creates a single-connection database instance for short-lived tasks.
 */
export const createJobDb = () => {
  const connectionString =
    process.env.DATABASE_PRIMARY_POOLER_URL?.trim() || resolveDatabaseUrl();

  const jobPool = new Pool({
    connectionString,
    max: 1,
    min: 0,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 15_000,
    allowExitOnIdle: true,
    ssl: resolveDatabaseSsl(connectionString),
  });

  const db = drizzle(jobPool, {
    schema,
    casing: "snake_case",
  });

  return {
    db: db as unknown as Database,
    disconnect: () => jobPool.end(),
  };
};
