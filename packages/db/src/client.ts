import { createLoggerWithContext } from "@midday/logger";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PgTransaction } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import {
  buildPoolConfig,
  type DatabaseSslConfig,
  resolveDatabaseSsl,
  resolveDatabaseUrl,
} from "./client-config";
import { createDrizzleLogger, instrumentPool } from "./instrument";
import { type ReplicatedDatabase, withReplicas } from "./replicas";
import * as schema from "./schema";

export {
  buildPoolConfig,
  type DatabaseSslConfig,
  resolveDatabaseSsl,
  resolveDatabaseUrl,
};

const logger = createLoggerWithContext("db");

const DEBUG_PERF = process.env.DEBUG_PERF === "true";
const DB_POOL_EVENT_LOGGING = process.env.DB_POOL_EVENT_LOGGING === "true";

const drizzleLogger = DEBUG_PERF ? createDrizzleLogger() : undefined;

function getPgErrorDetails(error: unknown) {
  const details: Record<string, unknown> = {};

  if (error && typeof error === "object") {
    const err = error as Record<string, unknown>;
    const fields = [
      "name",
      "message",
      "code",
      "errno",
      "syscall",
      "address",
      "port",
      "stack",
    ];

    for (const field of fields) {
      if (err[field] !== undefined) {
        details[field] = err[field];
      }
    }
  } else {
    details.message = String(error);
  }

  return details;
}

function getSinglePoolStats(pool: Pool) {
  return {
    total: pool.totalCount,
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  };
}

function attachPoolMonitoring(pool: Pool) {
  pool.on("error", (err) => {
    logger.error("primary pool: idle client error", {
      pool: "primary",
      ...getPgErrorDetails(err),
      stats: getSinglePoolStats(pool),
    });
  });

  if (!DB_POOL_EVENT_LOGGING) {
    return;
  }

  pool.on("connect", () => {
    logger.info("primary pool: client connected", {
      pool: "primary",
      stats: getSinglePoolStats(pool),
    });
  });

  pool.on("acquire", () => {
    logger.info("primary pool: client acquired", {
      pool: "primary",
      stats: getSinglePoolStats(pool),
    });
  });

  pool.on("remove", () => {
    logger.info("primary pool: client removed", {
      pool: "primary",
      stats: getSinglePoolStats(pool),
    });
  });
}

function createDrizzleClient(pool: Pool) {
  return drizzle(pool, {
    schema,
    casing: "snake_case",
    logger: drizzleLogger,
  });
}

type PrimaryDrizzle = ReturnType<typeof createDrizzleClient>;

let primaryPool: Pool | null = null;
let primaryDbInstance: PrimaryDrizzle | null = null;
let dbInstance: ReplicatedDatabase<PrimaryDrizzle> | null = null;

function getOrCreatePrimaryPool(): Pool {
  if (!primaryPool) {
    primaryPool = new Pool(buildPoolConfig());
    if (DEBUG_PERF) instrumentPool(primaryPool, "primary");
    attachPoolMonitoring(primaryPool);
  }

  return primaryPool;
}

function getPrimaryDbInstance(): PrimaryDrizzle {
  if (!primaryDbInstance) {
    primaryDbInstance = createDrizzleClient(getOrCreatePrimaryPool());
  }

  return primaryDbInstance;
}

/**
 * Get the singleton Drizzle database client (single primary pool, serverless-friendly).
 */
export function getDb(): ReplicatedDatabase<PrimaryDrizzle> {
  if (!dbInstance) {
    const primary = getPrimaryDbInstance();
    dbInstance = withReplicas(primary, [primary], (replicas) => replicas[0]!);
  }

  return dbInstance;
}

export const primaryDb: PrimaryDrizzle = new Proxy({} as PrimaryDrizzle, {
  get(_target, prop) {
    const instance = getPrimaryDbInstance();
    const value = Reflect.get(instance, prop, instance);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export const db: ReplicatedDatabase<PrimaryDrizzle> = new Proxy(
  {} as ReplicatedDatabase<PrimaryDrizzle>,
  {
    get(_target, prop) {
      const instance = getDb();
      const value = Reflect.get(instance, prop, instance);
      return typeof value === "function" ? value.bind(instance) : value;
    },
  },
);

export const connectDb = async () => {
  return getDb();
};

export type Database = ReplicatedDatabase<PrimaryDrizzle>;

export type TransactionClient = PgTransaction<
  NodePgQueryResultHKT,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

/** Use in query functions that should work both standalone and within transactions */
export type DatabaseOrTransaction = Database | TransactionClient;

export type DatabaseWithPrimary = Database & {
  $primary?: Database;
  usePrimaryOnly?: () => Database;
};

export function getPoolStats() {
  return {
    primary: primaryPool
      ? getSinglePoolStats(primaryPool)
      : { total: 0, idle: 0, waiting: 0 },
    replica: null,
  };
}

/**
 * Close the database pool gracefully
 */
export const closeDb = async (): Promise<void> => {
  if (primaryPool) {
    const pool = primaryPool;
    primaryPool = null;
    primaryDbInstance = null;
    dbInstance = null;
    await pool.end();
  }
};
