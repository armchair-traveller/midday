/**
 * Environment utility functions
 * Centralized logic for checking environment variables
 */

/**
 * Check if the worker is running in production environment
 * Checks WORKER_ENV
 */
export function isProduction(): boolean {
  return process.env.WORKER_ENV === "production";
}

/**
 * Check if the worker is running in staging environment
 * Checks WORKER_ENV or RAILWAY_ENVIRONMENT for staging indicators
 */
export function isStaging(): boolean {
  return (
    process.env.WORKER_ENV === "staging" ||
    process.env.RAILWAY_ENVIRONMENT === "staging"
  );
}

/**
 * Check if the worker is running in a non-production environment
 * Useful for skipping scheduled tasks or enabling debug features
 */
export function isDevelopment(): boolean {
  return !isProduction();
}

type BindHostRuntimeEnv = {
  MIDDAY_BIND_HOST?: string;
  NODE_ENV?: string;
  RAILWAY_ENVIRONMENT?: string;
  WORKER_ENV?: string;
};

/**
 * Local workers bind to loopback unless explicitly configured. Production
 * deployments retain the container-friendly all-interface default.
 */
export function getWorkerBindHost(
  runtimeEnv: BindHostRuntimeEnv = process.env as BindHostRuntimeEnv,
): string {
  if (runtimeEnv.MIDDAY_BIND_HOST) {
    return runtimeEnv.MIDDAY_BIND_HOST;
  }

  const production =
    runtimeEnv.NODE_ENV === "production" ||
    runtimeEnv.WORKER_ENV === "production" ||
    runtimeEnv.RAILWAY_ENVIRONMENT === "production";

  return production ? "0.0.0.0" : "127.0.0.1";
}
