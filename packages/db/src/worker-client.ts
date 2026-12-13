import { closeDb, type Database, getDb, getPoolStats } from "./client";

/**
 * Backwards-compatible alias delegating to the unified serverless DB client.
 */
export const getWorkerDb = (): Database => {
  return getDb();
};

export const getWorkerPoolStats = () => {
  return getPoolStats().primary;
};

export const closeWorkerDb = async (): Promise<void> => {
  await closeDb();
};
