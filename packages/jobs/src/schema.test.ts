import { describe, expect, test } from "bun:test";
import { importTransactionsSchema } from "./schema";

const importPayload = {
  inverted: false,
  filePath: ["team-id", "imports", "transactions.csv"],
  bankAccountId: "account-id",
  currency: "USD",
  teamId: "team-id",
  mappings: {
    amount: "Amount",
    date: "Date",
  },
};

describe("import transaction job schema", () => {
  test("accepts description-only mappings", () => {
    const result = importTransactionsSchema.safeParse({
      ...importPayload,
      mappings: {
        ...importPayload.mappings,
        description: "Description",
      },
    });

    expect(result.success).toBe(true);
  });

  test("accepts and retains counterparty-only mappings", () => {
    const result = importTransactionsSchema.safeParse({
      ...importPayload,
      mappings: {
        ...importPayload.mappings,
        counterparty: "From / To",
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.mappings.counterparty).toBe("From / To");
      expect(result.data.mappings.description).toBeUndefined();
    }
  });

  test("rejects mappings without a description or counterparty", () => {
    expect(importTransactionsSchema.safeParse(importPayload).success).toBe(
      false,
    );
  });
});
