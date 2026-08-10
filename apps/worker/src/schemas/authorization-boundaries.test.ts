import { describe, expect, test } from "bun:test";
import {
  inboxProviderInitialSetupSchema,
  inboxProviderSyncAccountSchema,
} from "./inbox";
import { updateAccountBaseCurrencySchema } from "./transactions";

const TEAM_ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_ID = "22222222-2222-4222-8222-222222222222";

describe("authorization-sensitive worker payloads", () => {
  test("inbox provider jobs require a team binding", () => {
    expect(
      inboxProviderInitialSetupSchema.safeParse({
        inboxAccountId: ACCOUNT_ID,
      }).success,
    ).toBe(false);
    expect(
      inboxProviderSyncAccountSchema.safeParse({ id: ACCOUNT_ID }).success,
    ).toBe(false);

    expect(
      inboxProviderInitialSetupSchema.safeParse({
        inboxAccountId: ACCOUNT_ID,
        teamId: TEAM_ID,
      }).success,
    ).toBe(true);
    expect(
      inboxProviderSyncAccountSchema.safeParse({
        id: ACCOUNT_ID,
        teamId: TEAM_ID,
      }).success,
    ).toBe(true);
  });

  test("per-account base currency jobs require a team binding", () => {
    const payload = {
      accountId: ACCOUNT_ID,
      currency: "USD",
      balance: 100,
      baseCurrency: "EUR",
    };

    expect(updateAccountBaseCurrencySchema.safeParse(payload).success).toBe(
      false,
    );
    expect(
      updateAccountBaseCurrencySchema.safeParse({
        ...payload,
        teamId: TEAM_ID,
      }).success,
    ).toBe(true);
  });
});
