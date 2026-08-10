import { afterEach, describe, expect, test } from "bun:test";
import {
  assertBankingEnabled,
  BANKING_DISABLED_MESSAGE,
  isBankingEnabled,
} from "./config";
import { createBankingEnv } from "./env";

const originalBankingFlag = process.env.MIDDAY_BANKING_ENABLED;

afterEach(() => {
  if (originalBankingFlag === undefined) {
    delete process.env.MIDDAY_BANKING_ENABLED;
  } else {
    process.env.MIDDAY_BANKING_ENABLED = originalBankingFlag;
  }
});

describe("banking feature configuration", () => {
  test("requires the exact true opt-in", () => {
    expect(isBankingEnabled({ MIDDAY_BANKING_ENABLED: "true" })).toBe(true);

    for (const value of [undefined, "false", "TRUE", "1", true]) {
      expect(isBankingEnabled({ MIDDAY_BANKING_ENABLED: value })).toBe(false);
    }

    expect(isBankingEnabled({ BANKING_ENABLED: "true" })).toBe(false);
  });

  test("fails closed before a disabled banking operation can run", () => {
    expect(() => assertBankingEnabled({})).toThrow(BANKING_DISABLED_MESSAGE);
    expect(() =>
      assertBankingEnabled({ MIDDAY_BANKING_ENABLED: "false" }),
    ).toThrow(BANKING_DISABLED_MESSAGE);
  });

  test("does not require provider or logo credentials while disabled", () => {
    const disabled = createBankingEnv({});

    expect(disabled.PLAID_CLIENT_ID).toBeUndefined();
    expect(disabled.GOCARDLESS_SECRET_ID).toBeUndefined();
    expect(disabled.ENABLEBANKING_APPLICATION_ID).toBeUndefined();
    expect(disabled.TELLER_CERT_BASE64).toBeUndefined();
    expect(disabled.R2_ENDPOINT).toBeUndefined();
    expect(disabled.LOGO_DEV_TOKEN).toBeUndefined();
    expect(createBankingEnv({ MIDDAY_BANKING_ENABLED: "false" })).toMatchObject(
      { MIDDAY_BANKING_ENABLED: "false" },
    );
  });

  test("strictly validates every credential when enabled", () => {
    expect(() => createBankingEnv({ MIDDAY_BANKING_ENABLED: "true" })).toThrow(
      "Invalid environment variables",
    );

    const configured = createBankingEnv({
      MIDDAY_BANKING_ENABLED: "true",
      PLAID_CLIENT_ID: "plaid-client",
      PLAID_SECRET: "plaid-secret",
      GOCARDLESS_SECRET_ID: "gocardless-id",
      GOCARDLESS_SECRET_KEY: "gocardless-key",
      ENABLEBANKING_APPLICATION_ID: "enablebanking-app",
      ENABLE_BANKING_KEY_CONTENT: "enablebanking-key",
      ENABLEBANKING_REDIRECT_URL: "https://example.com/enablebanking/callback",
      TELLER_CERT_BASE64: "dGVzdA==",
      TELLER_KEY_BASE64: "dGVzdA==",
      R2_ENDPOINT: "https://example.r2.cloudflarestorage.com",
      R2_ACCESS_KEY_ID: "r2-access",
      R2_SECRET_ACCESS_KEY: "r2-secret",
      R2_BUCKET_NAME: "bank-logos",
      LOGO_DEV_TOKEN: "logo-token",
    });

    expect(configured.PLAID_ENVIRONMENT).toBe("production");
    expect(configured.R2_BUCKET_NAME).toBe("bank-logos");
  });
});
