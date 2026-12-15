import { describe, expect, mock, test } from "bun:test";
import { and } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Database } from "../client";
import {
  convertAccountBalanceToCurrency,
  getCashBalance,
  getNetPosition,
} from "../queries/bank-accounts";
import {
  clearExchangeRateCache,
  getExchangeRatesBatch,
} from "../queries/exhange-rates";
import { calculateAverageMonthlyExpense } from "../queries/reports";
import {
  buildRunningTimerConditions,
  getCurrentTimer,
  stopTimer,
} from "../queries/tracker-entries";

const pgDialect = new PgDialect();

describe("Multi-currency Cash Balance & Net Position conversion", () => {
  test("convertAccountBalanceToCurrency resolves same currency, stored baseBalance (including 0), FX rate, and never falls back 1:1 on missing rate", () => {
    const rates = new Map<string, number>([
      ["EUR:USD", 1.1],
      ["JPY:USD", 0.0065],
    ]);

    // 1. Same currency
    expect(
      convertAccountBalanceToCurrency(
        {
          balance: 1000,
          currency: "USD",
          baseBalance: null,
          baseCurrency: null,
        },
        "USD",
        rates,
      ),
    ).toBe(1000);

    // 2. Stored baseBalance when baseCurrency matches target (including 0)
    expect(
      convertAccountBalanceToCurrency(
        {
          balance: 500,
          currency: "GBP",
          baseBalance: 635,
          baseCurrency: "USD",
        },
        "USD",
        rates,
      ),
    ).toBe(635);
    expect(
      convertAccountBalanceToCurrency(
        { balance: 0, currency: "GBP", baseBalance: 0, baseCurrency: "USD" },
        "USD",
        rates,
      ),
    ).toBe(0);

    // 3. Fallback to exchange_rates table when baseCurrency differs or baseBalance is null
    expect(
      convertAccountBalanceToCurrency(
        {
          balance: 1000,
          currency: "EUR",
          baseBalance: 1000,
          baseCurrency: "EUR",
        },
        "USD",
        rates,
      ),
    ).toBe(1100);
    expect(
      convertAccountBalanceToCurrency(
        {
          balance: 100_000,
          currency: "JPY",
          baseBalance: null,
          baseCurrency: null,
        },
        "USD",
        rates,
      ),
    ).toBe(650);

    // 4. Missing exchange rate returns null instead of corrupting totals 1:1
    expect(
      convertAccountBalanceToCurrency(
        {
          balance: 1_000_000,
          currency: "VND",
          baseBalance: null,
          baseCurrency: null,
        },
        "USD",
        rates,
      ),
    ).toBeNull();
  });

  test("getCashBalance converts via exchange_rates and excludes accounts with missing rates instead of summing 1:1", async () => {
    clearExchangeRateCache();

    const fakeDb = {
      select: mock(() => ({
        from: () => ({
          where: () => Promise.resolve([{ base: "EUR", rate: 1.1 }]),
        }),
      })),
      query: {
        bankAccounts: {
          findMany: mock(async () => [
            {
              id: "acc-usd",
              name: "US Checking",
              currency: "USD",
              balance: 1000,
              baseCurrency: "USD",
              baseBalance: 1000,
              type: "depository",
              bankConnection: null,
            },
            {
              id: "acc-eur",
              name: "EU Checking",
              currency: "EUR",
              balance: 2000,
              baseCurrency: "EUR",
              baseBalance: 2000,
              type: "depository",
              bankConnection: null,
            },
            {
              id: "acc-jpy-missing",
              name: "JP Account (missing FX)",
              currency: "JPY",
              balance: 500_000,
              baseCurrency: "JPY",
              baseBalance: 500_000,
              type: "depository",
              bankConnection: null,
            },
          ]),
        },
      },
    } as unknown as Database;

    const result = await getCashBalance(fakeDb, {
      teamId: "team-1",
      currency: "USD",
    });

    // 1000 USD + (2000 EUR * 1.1 = 2200 USD) = 3200 USD; 500,000 JPY is NOT added 1:1!
    expect(result.totalBalance).toBe(3200);
    expect(result.currency).toBe("USD");
    expect(result.accountBreakdown.map((a) => a.id)).toEqual([
      "acc-usd",
      "acc-eur",
    ]);
  });

  test("getNetPosition converts foreign cash and credit balances cleanly without 1:1 corruption", async () => {
    clearExchangeRateCache();

    let findManyCall = 0;
    const fakeDb = {
      select: mock(() => ({
        from: () => ({
          where: () => Promise.resolve([{ base: "EUR", rate: 1.1 }]),
        }),
      })),
      query: {
        bankAccounts: {
          findMany: mock(async () => {
            findManyCall += 1;
            if (findManyCall === 1) {
              // Cash accounts
              return [
                {
                  id: "cash-eur",
                  name: "EU Cash",
                  currency: "EUR",
                  balance: 1000,
                  baseCurrency: null,
                  baseBalance: null,
                },
                {
                  id: "cash-missing",
                  name: "Unknown Currency",
                  currency: "XYZ",
                  balance: 999_999,
                  baseCurrency: null,
                  baseBalance: null,
                },
              ];
            }
            // Credit accounts
            return [
              {
                id: "card-eur",
                name: "EU Card",
                currency: "EUR",
                balance: -200,
                baseCurrency: null,
                baseBalance: null,
              },
            ];
          }),
        },
      },
    } as unknown as Database;

    const result = await getNetPosition(fakeDb, {
      teamId: "team-1",
      currency: "USD",
    });

    // Cash: 1000 EUR * 1.1 = 1100 USD (XYZ ignored); Debt: |-200 EUR * 1.1| = 220 USD
    expect(result.cash).toBe(1100);
    expect(result.creditDebt).toBe(220);
    expect(result.netPosition).toBe(880);
  });

  test("getExchangeRatesBatch ignores zero and negative rates", async () => {
    clearExchangeRateCache();

    const fakeDb = {
      select: mock(() => ({
        from: () => ({
          where: () =>
            Promise.resolve([
              { base: "EUR", rate: 1.08543212 },
              { base: "VND", rate: 0 },
              { base: "BAD", rate: -1.5 },
            ]),
        }),
      })),
    } as unknown as Database;

    const map = await getExchangeRatesBatch(fakeDb, {
      pairs: [
        { base: "EUR", target: "USD" },
        { base: "VND", target: "USD" },
        { base: "BAD", target: "USD" },
      ],
    });

    expect(map.get("EUR:USD")).toBe(1.08543212);
    expect(map.has("VND:USD")).toBe(false);
    expect(map.has("BAD:USD")).toBe(false);
  });
});

describe("Average Monthly Expenses calculation (recurring + non-recurring)", () => {
  test("includes recurring_value alongside non-recurring value", () => {
    const avg = calculateAverageMonthlyExpense([
      { value: "500", recurring_value: 300 }, // 800
      { value: "1000", recurring_value: 200 }, // 1200
    ]);

    expect(avg).toBe(1000);
  });

  test("returns accurate average when all expenses are marked recurring", () => {
    const avg = calculateAverageMonthlyExpense([
      { value: "0", recurring_value: 1500 },
      { value: "0", recurring_value: 900 },
    ]);

    expect(avg).toBe(1200);
  });

  test("returns 0 for empty series", () => {
    expect(calculateAverageMonthlyExpense([])).toBe(0);
  });
});

describe("Live Time Tracker across UTC midnight", () => {
  test("buildRunningTimerConditions omits any server-midnight start >= / start <= cutoff", () => {
    const conditions = buildRunningTimerConditions({
      teamId: "team-1",
      assignedId: "user-1",
    });

    const compiled = pgDialect.sqlToQuery(and(...conditions)!);
    expect(compiled.sql).toContain('"team_id" = $1');
    expect(compiled.sql).toContain('"stop" is null');
    expect(compiled.sql).toContain('"start" is not null');
    expect(compiled.sql).toContain('"assigned_id" = $2');
    expect(compiled.sql).not.toContain(">=");
    expect(compiled.sql).not.toContain("<=");
  });

  test("getCurrentTimer and stopTimer find and stop a timer started before UTC midnight", async () => {
    const overnightEntry = {
      id: "entry-overnight",
      teamId: "team-1",
      projectId: "proj-1",
      assignedId: "user-1",
      description: "Late night work",
      date: "2026-12-14",
      start: "2026-12-14T22:30:00.000Z",
      stop: null,
      duration: null,
      user: { id: "user-1", fullName: "Owner", avatarUrl: null },
      trackerProject: { id: "proj-1", name: "Midday", customer: null },
    };

    const stoppedEntry = {
      ...overnightEntry,
      stop: "2026-12-15T01:30:00.000Z",
      duration: 10800,
    };

    let findFirstCall = 0;
    const findFirst = mock(async () => {
      findFirstCall += 1;
      // 1st call: getCurrentTimer
      // 2nd call: getCurrentRunningTimer inside stopTimer
      // 3rd call: entry fetch inside stopTimer
      // 4th call: updated entry fetch inside stopTimer
      return findFirstCall === 4 ? stoppedEntry : overnightEntry;
    });

    const updateSet = mock(() => ({
      where: () => Promise.resolve(),
    }));

    const fakeDb = {
      query: {
        trackerEntries: { findFirst },
      },
      update: mock(() => ({ set: updateSet })),
    } as unknown as Database;

    const active = await getCurrentTimer(fakeDb, {
      teamId: "team-1",
      assignedId: "user-1",
    });
    expect(active?.id).toBe("entry-overnight");
    expect(active?.start).toBe("2026-12-14T22:30:00.000Z");

    const stopped = await stopTimer(fakeDb, {
      teamId: "team-1",
      assignedId: "user-1",
      stop: "2026-12-15T01:30:00.000Z",
    });

    expect(stopped.discarded).toBe(false);
    expect(stopped.duration).toBe(10800);
    expect(updateSet).toHaveBeenCalledWith({
      stop: "2026-12-15T01:30:00.000Z",
      duration: 10800,
    });
  });
});
