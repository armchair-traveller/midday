import { describe, expect, it } from "bun:test";
import { transform } from "./transform";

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
  it("uses currency precision when parsing an ambiguous amount", () => {
    const result = transform({
      transaction: {
        ...baseTransaction,
        amount: "1,234",
        currency: "KWD",
      },
      inverted: false,
    });

    expect(result.amount).toBe(1.234);
  });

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

  it("gives repeated rows distinct IDs across import chunks", () => {
    const fingerprintOccurrences = new Map<string, number>();
    const firstChunk = transform({
      transaction: baseTransaction,
      inverted: false,
      fingerprintOccurrences,
    });
    const secondChunk = transform({
      transaction: baseTransaction,
      inverted: false,
      fingerprintOccurrences,
    });

    expect(firstChunk.internal_id).not.toBe(secondChunk.internal_id);
  });

  it("recreates the same IDs when the ordered import is retried", () => {
    const transformImport = () => {
      const fingerprintOccurrences = new Map<string, number>();

      return [baseTransaction, baseTransaction, baseTransaction].map(
        (transaction) =>
          transform({
            transaction,
            inverted: false,
            fingerprintOccurrences,
          }).internal_id,
      );
    };

    const firstAttempt = transformImport();
    const retry = transformImport();

    expect(new Set(firstAttempt).size).toBe(3);
    expect(retry).toEqual(firstAttempt);
  });
});
