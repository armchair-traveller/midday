import { describe, expect, it } from "bun:test";
import { mapTransactions } from "./mappings";
import {
  deriveLatestBalanceFromTransactions,
  transform,
  transformTransactions,
} from "./transform";

const baseTransaction = {
  teamId: "team-1",
  bankAccountId: "bank-1",
  date: "2026-02-25",
  amount: "100.50",
  currency: "sek",
  description: "Coffee Shop",
  counterparty: "Acme AB",
};

describe("transform internal_id", () => {
  it("generates deterministic internal_id for identical input", () => {
    const first = transform({
      transaction: baseTransaction,
      inverted: false,
    });
    const second = transform({
      transaction: baseTransaction,
      inverted: false,
    });

    expect(first.internal_id).toBe(second.internal_id);
  });

  it("changes internal_id when transaction fingerprint changes", () => {
    const first = transform({
      transaction: baseTransaction,
      inverted: false,
    });
    const second = transform({
      transaction: {
        ...baseTransaction,
        amount: "101.50",
      },
      inverted: false,
    });

    expect(first.internal_id).not.toBe(second.internal_id);
  });

  it("assigns distinct occurrence-indexed internal_ids to identical same-day charges in one batch while staying idempotent across re-imports", () => {
    const batch = [
      { ...baseTransaction, amount: "-4.50", description: "Blue Bottle" },
      { ...baseTransaction, amount: "-4.50", description: "Blue Bottle" },
      { ...baseTransaction, amount: "-4.50", description: "Blue Bottle" },
      { ...baseTransaction, amount: "-12.00", description: "Lunch" },
    ];

    const firstImport = transformTransactions(batch, false);
    const reImport = transformTransactions(batch, false);

    // All three identical same-day charges receive distinct internal_ids
    expect(new Set(firstImport.map((t) => t.internal_id)).size).toBe(4);
    expect(firstImport[0]!.internal_id).not.toBe(firstImport[1]!.internal_id);
    expect(firstImport[1]!.internal_id).not.toBe(firstImport[2]!.internal_id);

    // Re-importing the exact same CSV produces identical internal_ids (idempotent)
    expect(reImport.map((t) => t.internal_id)).toEqual(
      firstImport.map((t) => t.internal_id),
    );
  });
});

describe("mapTransactions", () => {
  it("matches trimmed headers and ignores 'None' sentinel mappings", () => {
    const mapped = mapTransactions(
      [
        {
          Date: "2026-03-01",
          Description: "Coffee",
          Amount: "$12.50",
          Balance: "$1,500.00",
        },
      ],
      {
        date: " Date ",
        description: " Description ",
        amount: " Amount ",
        balance: " Balance ",
        counterparty: "None",
      },
      "USD",
      "team-1",
      "bank-1",
    );

    expect(mapped).toHaveLength(1);
    expect(mapped[0]).toMatchObject({
      date: "2026-03-01",
      description: "Coffee",
      amount: "$12.50",
      balance: "$1,500.00",
    });
    expect(mapped[0]?.counterparty).toBeUndefined();
  });
});

describe("deriveLatestBalanceFromTransactions", () => {
  it("picks the latest row across ALL rows in an oldest-first CSV (not limited to first 3 rows)", () => {
    const rows = [
      { date: "2026-01-01", balance: "$1,000.00" },
      { date: "2026-01-02", balance: "$1,100.00" },
      { date: "2026-01-03", balance: "$1,200.00" },
      { date: "2026-01-04", balance: "$1,350.00" },
      { date: "2026-01-05", balance: "$2,450.75" },
      { date: "2026-01-05", balance: "$2,500.00" },
    ];

    expect(deriveLatestBalanceFromTransactions(rows)).toBe(2500);
  });

  it("picks the first row of the latest date in a newest-first CSV", () => {
    const rows = [
      { date: "2026-01-05", balance: "3.450,25 €" },
      { date: "2026-01-05", balance: "3.500,00 €" },
      { date: "2026-01-04", balance: "3.200,00 €" },
      { date: "2026-01-01", balance: "1.000,00 €" },
    ];

    expect(deriveLatestBalanceFromTransactions(rows)).toBe(3450.25);
  });

  it("ignores rows with missing or invalid dates/balances", () => {
    const rows = [
      { date: "invalid", balance: "9999.99" },
      { date: "2026-02-01", balance: "" },
      { date: "2026-02-02", balance: "500.00" },
      { date: "2026-02-03", balance: "N/A" },
    ];

    expect(deriveLatestBalanceFromTransactions(rows)).toBe(500);
    expect(deriveLatestBalanceFromTransactions([])).toBeUndefined();
  });
});
