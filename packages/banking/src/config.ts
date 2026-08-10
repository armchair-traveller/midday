export const BANKING_DISABLED_MESSAGE =
  "Banking is disabled. Set MIDDAY_BANKING_ENABLED=true to enable banking integrations.";

type BankingRuntimeEnv = {
  MIDDAY_BANKING_ENABLED?: string | boolean | number;
};

type RuntimeEnvironment =
  | BankingRuntimeEnv
  | Record<string, string | boolean | number | undefined>;

/**
 * Banking is an explicit opt-in for self-hosted deployments. Only the exact
 * string "true" enables provider configuration and network operations.
 */
export function isBankingEnabled(
  runtimeEnv: RuntimeEnvironment = process.env,
): boolean {
  return runtimeEnv.MIDDAY_BANKING_ENABLED === "true";
}

/** Prevent disabled deployments from accidentally contacting a provider. */
export function assertBankingEnabled(
  runtimeEnv: RuntimeEnvironment = process.env,
): void {
  if (!isBankingEnabled(runtimeEnv)) {
    throw new Error(BANKING_DISABLED_MESSAGE);
  }
}
