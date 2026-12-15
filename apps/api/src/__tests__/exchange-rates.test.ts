import { describe, expect, mock, test } from "bun:test";
import type { Database } from "@midday/db/client";
import {
  buildPairwiseExchangeRates,
  fetchLatestExchangeRates,
  syncExchangeRates,
} from "../services/exchange-rates";

describe("Exchange Rates Service: buildPairwiseExchangeRates", () => {
  test("computes pairwise rates with exact base->target multiplication direction", () => {
    // 1 USD = 0.909091 EUR (~1.10 USD per EUR)
    // 1 USD = 0.787402 GBP (~1.27 USD per GBP)
    const pairs = buildPairwiseExchangeRates(
      "USD",
      {
        USD: 1,
        EUR: 0.909091,
        GBP: 0.787402,
      },
      {
        currencies: ["USD", "EUR", "GBP"],
        updatedAt: "2026-12-15T00:00:00.000Z",
      },
    );

    // 3 currencies -> 3 * 2 = 6 directed pairs (never base === target)
    expect(pairs).toHaveLength(6);
    expect(pairs.every((p) => p.base !== p.target)).toBe(true);
    expect(pairs.every((p) => p.updatedAt === "2026-12-15T00:00:00.000Z")).toBe(
      true,
    );

    const byKey = new Map(pairs.map((p) => [`${p.base}:${p.target}`, p.rate]));

    // EUR -> USD: 1500 EUR * rate should equal ~1650 USD
    const eurToUsd = byKey.get("EUR:USD")!;
    expect(eurToUsd).toBeCloseTo(1.1, 4);
    expect(1500 * eurToUsd).toBeCloseTo(1650, 0);

    // USD -> EUR: 1000 USD * rate should equal ~909.09 EUR
    const usdToEur = byKey.get("USD:EUR")!;
    expect(usdToEur).toBeCloseTo(0.909091, 5);

    // GBP -> EUR: 1 GBP = (0.909091 / 0.787402) EUR ≈ 1.154545 EUR
    const gbpToEur = byKey.get("GBP:EUR")!;
    expect(gbpToEur).toBeCloseTo(0.909091 / 0.787402, 5);

    // Inverse pairs multiply back to ~1
    expect(eurToUsd * usdToEur).toBeCloseTo(1, 5);
  });

  test("normalizes currency codes, includes extraCurrencies, and filters invalid/overflow rates", () => {
    const pairs = buildPairwiseExchangeRates(
      "usd",
      {
        eur: 0.92,
        mad: 10.0,
        bad: -5,
        zero: 0,
        huge: 200_000_000,
        INVALID_CODE: 2,
      },
      {
        currencies: ["USD", "EUR"],
        extraCurrencies: ["mad"],
        updatedAt: "2026-12-15T00:00:00.000Z",
      },
    );

    const keys = pairs.map((p) => `${p.base}:${p.target}`).sort();
    expect(keys).toEqual([
      "EUR:MAD",
      "EUR:USD",
      "MAD:EUR",
      "MAD:USD",
      "USD:EUR",
      "USD:MAD",
    ]);

    const madToUsd = pairs.find((p) => p.base === "MAD" && p.target === "USD");
    expect(madToUsd?.rate).toBe(0.1);
  });

  test("preserves 8-decimal precision for USD->EUR, JPY->USD, and VND->KWD", () => {
    const pairs = buildPairwiseExchangeRates(
      "USD",
      {
        USD: 1,
        EUR: 0.85432176,
        JPY: 155,
        VND: 25_225.59,
        KWD: 0.3075,
      },
      {
        currencies: ["USD", "EUR", "JPY", "VND", "KWD"],
        updatedAt: "2026-12-15T00:00:00.000Z",
      },
    );

    const byKey = new Map(pairs.map((p) => [`${p.base}:${p.target}`, p.rate]));

    // USD -> EUR keeps all 8 decimal places
    expect(byKey.get("USD:EUR")).toBe(0.85432176);

    // JPY -> USD: 1 / 155 = 0.0064516129... -> 0.00645161 (8 decimals, never 0.01)
    expect(byKey.get("JPY:USD")).toBe(0.00645161);

    // VND -> KWD: 0.3075 / 25225.59 = 0.000012190002... -> 0.00001219 (8 decimals, never 0.00)
    expect(byKey.get("VND:KWD")).toBe(0.00001219);
  });

  test("rejects non-positive, underflow-to-zero, and overflow rates", () => {
    const pairs = buildPairwiseExchangeRates(
      "USD",
      {
        USD: 1,
        NEG: -0.5,
        ZRO: 0,
        BIG: 2_000_000_000_000, // exceeds numeric(20, 8) MAX_SAFE_RATE; inverse 5e-13 rounds to 0 at 8 decimals
        HUG: 500_000_000, // USD->HUG fits MAX_SAFE_RATE, but HUG->USD = 2e-9 rounds to 0 at 8 decimals
      },
      {
        currencies: ["USD", "NEG", "ZRO", "BIG", "HUG"],
        updatedAt: "2026-12-15T00:00:00.000Z",
      },
    );

    const byKey = new Map(pairs.map((p) => [`${p.base}:${p.target}`, p.rate]));

    // NEG and ZRO are dropped at input parsing
    expect(byKey.has("USD:NEG")).toBe(false);
    expect(byKey.has("NEG:USD")).toBe(false);
    expect(byKey.has("USD:ZRO")).toBe(false);
    expect(byKey.has("ZRO:USD")).toBe(false);

    // USD->BIG exceeds MAX_SAFE_RATE; BIG->USD rounds to 0 at 8 decimals
    expect(byKey.has("USD:BIG")).toBe(false);
    expect(byKey.has("BIG:USD")).toBe(false);

    // USD->HUG is valid (<= 999_999_999_999), while HUG->USD (2e-9) rounds to 0 and is skipped
    expect(byKey.get("USD:HUG")).toBe(500_000_000);
    expect(byKey.has("HUG:USD")).toBe(false);

    // Every emitted rate is strictly positive and within numeric(20, 8) bounds
    expect(pairs.every((p) => p.rate > 0 && p.rate <= 999_999_999_999)).toBe(
      true,
    );
  });
});

describe("Exchange Rates Service: fetchLatestExchangeRates & fallback", () => {
  test("uses primary open-er-api provider when healthy", async () => {
    const fetchMock = mock(async (input: string | URL | Request) => {
      const url = String(input);
      expect(url).toContain("open.er-api.com");
      return new Response(
        JSON.stringify({
          result: "success",
          base_code: "USD",
          rates: { USD: 1, EUR: 0.92, GBP: 0.79 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await fetchLatestExchangeRates({
      fetchFn: fetchMock as unknown as typeof fetch,
      currencies: ["USD", "EUR", "GBP"],
      updatedAt: "2026-12-15T00:00:00.000Z",
    });

    expect(result.provider).toBe("open-er-api");
    expect(result.anchorBase).toBe("USD");
    expect(result.rates).toHaveLength(6);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("falls back cleanly to Frankfurter ECB provider when primary fails", async () => {
    let callCount = 0;
    const fetchMock = mock(async (input: string | URL | Request) => {
      callCount += 1;
      const url = String(input);
      if (callCount === 1) {
        expect(url).toContain("open.er-api.com");
        return new Response("Service Unavailable", { status: 503 });
      }
      expect(url).toContain("api.frankfurter.dev");
      return new Response(
        JSON.stringify({
          amount: 1,
          base: "USD",
          date: "2026-12-15",
          rates: { EUR: 0.91, GBP: 0.78 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await fetchLatestExchangeRates({
      fetchFn: fetchMock as unknown as typeof fetch,
      currencies: ["USD", "EUR", "GBP"],
      updatedAt: "2026-12-15T00:00:00.000Z",
    });

    expect(result.provider).toBe("frankfurter-ecb");
    expect(result.rates).toHaveLength(6);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("throws descriptive error when all providers fail", async () => {
    const fetchMock = mock(async () => {
      throw new Error("Network down");
    });

    await expect(
      fetchLatestExchangeRates({
        fetchFn: fetchMock as unknown as typeof fetch,
        currencies: ["USD", "EUR"],
      }),
    ).rejects.toThrow("All exchange rate providers failed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("syncExchangeRates upserts computed pairs via upsertFn", async () => {
    const fetchMock = mock(async () => {
      return new Response(
        JSON.stringify({
          result: "success",
          base_code: "USD",
          rates: { USD: 1, EUR: 0.92, CAD: 1.38 },
        }),
        { status: 200 },
      );
    });
    const upsertFn = mock(async (_db: Database, { rates }) => ({
      totalProcessed: rates.length,
      batchesProcessed: 1,
    }));

    const result = await syncExchangeRates({} as Database, {
      fetchFn: fetchMock as unknown as typeof fetch,
      upsertFn,
      currencies: ["USD", "EUR", "CAD"],
    });

    expect(result).toEqual({ updated: 6, provider: "open-er-api" });
    expect(upsertFn).toHaveBeenCalledTimes(1);
  });
});
