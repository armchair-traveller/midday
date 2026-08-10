import { describe, expect, test } from "bun:test";
import { initialInboxSetupSchema, syncInboxAccountSchema } from "@jobs/schema";
import {
  decodeInboxSchedulerExternalId,
  encodeInboxSchedulerExternalId,
} from "./scheduler-payload";

const TEAM_ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_ID = "22222222-2222-4222-8222-222222222222";

describe("inbox provider job identity", () => {
  test("Trigger payload schemas reject an account without its team", () => {
    expect(initialInboxSetupSchema.safeParse({ id: ACCOUNT_ID }).success).toBe(
      false,
    );
    expect(syncInboxAccountSchema.safeParse({ id: ACCOUNT_ID }).success).toBe(
      false,
    );
  });

  test("scheduled sync identities round-trip both account and team", () => {
    const externalId = encodeInboxSchedulerExternalId({
      id: ACCOUNT_ID,
      teamId: TEAM_ID,
    });

    expect(decodeInboxSchedulerExternalId(externalId)).toEqual({
      id: ACCOUNT_ID,
      teamId: TEAM_ID,
    });
  });

  test("legacy account-only scheduler identities fail closed", () => {
    expect(() => decodeInboxSchedulerExternalId(ACCOUNT_ID)).toThrow(
      "Invalid inbox scheduler identity",
    );
  });
});
