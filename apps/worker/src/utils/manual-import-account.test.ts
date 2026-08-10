import { describe, expect, test } from "bun:test";
import {
  getLatestImportBalance,
  getManualImportAccountUpdate,
  updateImportBalanceState,
} from "./manual-import-account";

describe("manual import account updates", () => {
  test("selects the last balance on the latest day in an ascending file", () => {
    const firstChunk = updateImportBalanceState([
      { date: "2026-01-01", balance: "100.00" },
      { date: "2026-01-02", balance: "200.00" },
    ]);
    const fullFile = updateImportBalanceState(
      [
        { date: "2026-01-04 09:00", balance: "300.00" },
        { date: "2026-01-04 17:00", balance: "1.234,56" },
      ],
      firstChunk,
    );

    expect(getLatestImportBalance(fullFile)).toEqual({
      date: "2026-01-04",
      balance: 1234.56,
    });
  });

  test("selects the first balance on the latest day in a descending file", () => {
    const firstChunk = updateImportBalanceState([
      { date: "2026-01-04 17:00", balance: "1.234,56" },
      { date: "2026-01-04 09:00", balance: "300.00" },
    ]);
    const fullFile = updateImportBalanceState(
      [
        { date: "2026-01-02", balance: "200.00" },
        { date: "2026-01-01", balance: "100.00" },
      ],
      firstChunk,
    );

    expect(getLatestImportBalance(fullFile)).toEqual({
      date: "2026-01-04",
      balance: 1234.56,
    });
  });

  test("keeps the first finite balance when every valid row has one date", () => {
    const state = updateImportBalanceState([
      { date: "2026-01-04 17:00", balance: "500.00" },
      { date: "2026-01-04 09:00", balance: "300.00" },
    ]);

    expect(getLatestImportBalance(state)).toEqual({
      date: "2026-01-04",
      balance: 500,
    });
  });

  test("uses currency precision to disambiguate a three-decimal balance", () => {
    const state = updateImportBalanceState(
      [{ date: "2026-01-04", balance: "1,234" }],
      {},
      "KWD",
    );

    expect(getLatestImportBalance(state)).toEqual({
      date: "2026-01-04",
      balance: 1.234,
    });
  });

  test("ignores invalid date and balance pairs", () => {
    expect(
      getLatestImportBalance(
        updateImportBalanceState([
          { date: "not-a-date", balance: "900" },
          { date: "2026-01-04", balance: "not-a-balance" },
          { date: "2026-01-03", balance: "300" },
        ]),
      ),
    ).toEqual({ date: "2026-01-03", balance: 300 });
  });

  test("returns no balance when the mapping is absent or invalid", () => {
    expect(
      getLatestImportBalance(
        updateImportBalanceState([
          { date: "2026-01-01" },
          { date: "2026-01-02", balance: "not-a-balance" },
        ]),
      ),
    ).toBeUndefined();
  });

  test("updates a manual account with a finite full-file balance", () => {
    expect(
      getManualImportAccountUpdate({
        manual: true,
        currency: "EUR",
        balance: 1234.56,
      }),
    ).toEqual({ currency: "EUR", balance: 1234.56 });
  });

  test("updates only currency when no finite balance is available", () => {
    expect(
      getManualImportAccountUpdate({
        manual: true,
        currency: "USD",
        balance: Number.NaN,
      }),
    ).toEqual({ currency: "USD" });
  });

  test("never changes provider-managed accounts", () => {
    expect(
      getManualImportAccountUpdate({
        manual: false,
        currency: "USD",
        balance: 42,
      }),
    ).toBeNull();
  });
});
