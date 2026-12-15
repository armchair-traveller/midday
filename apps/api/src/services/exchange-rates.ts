import type { Database } from "@midday/db/client";
import { type ExchangeRateData, upsertExchangeRates } from "@midday/db/queries";
import { createLoggerWithContext } from "@midday/logger";

const logger = createLoggerWithContext("services:exchange-rates");

/**
 * Curated major world currencies synced daily into `exchange_rates`.
 * Covers all 31 ECB/Frankfurter currencies plus high-volume global currencies
 * supported by Open Exchange Rates (`open.er-api.com`), keeping pairwise upserts
 * fast (~2,200 rows) within Vercel serverless cron execution limits.
 */
export const MAJOR_EXCHANGE_RATE_CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "CAD",
  "AUD",
  "JPY",
  "CHF",
  "SEK",
  "NOK",
  "DKK",
  "SGD",
  "HKD",
  "CNY",
  "INR",
  "BRL",
  "MXN",
  "NZD",
  "PLN",
  "CZK",
  "HUF",
  "RON",
  "BGN",
  "ISK",
  "TRY",
  "ZAR",
  "KRW",
  "IDR",
  "MYR",
  "PHP",
  "THB",
  "ILS",
  "AED",
  "SAR",
  "QAR",
  "KWD",
  "BHD",
  "OMR",
  "TWD",
  "VND",
  "ARS",
  "CLP",
  "COP",
  "PEN",
  "EGP",
  "NGN",
  "KES",
  "UAH",
  "PKR",
] as const;

const ISO_CURRENCY_RE = /^[A-Z]{3}$/;
const RATE_SCALE = 100_000_000; // 8 decimal places matching Postgres numeric(20, 8)
const MAX_SAFE_RATE = 999_999_999_999; // Fits Postgres numeric(20, 8) (12 integer digits) without overflow
const DEFAULT_TIMEOUT_MS = 8_000;

export type FxProviderConfig = {
  name: string;
  url: string;
  parse: (payload: unknown) => {
    anchorBase: string;
    rates: Record<string, number>;
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseNumericRatesMap(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) {
    throw new Error("Exchange rate response missing rates object");
  }

  const parsed: Record<string, number> = {};
  for (const [code, value] of Object.entries(raw)) {
    const normalized = code.trim().toUpperCase();
    if (!ISO_CURRENCY_RE.test(normalized)) continue;
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      parsed[normalized] = value;
    }
  }

  if (Object.keys(parsed).length === 0) {
    throw new Error("Exchange rate response contained no valid rates");
  }

  return parsed;
}

export const DEFAULT_FX_PROVIDERS: readonly FxProviderConfig[] = [
  {
    name: "open-er-api",
    url: "https://open.er-api.com/v6/latest/USD",
    parse(payload: unknown) {
      if (!isRecord(payload)) {
        throw new Error("Invalid open.er-api.com response");
      }
      if (payload.result !== "success") {
        throw new Error(
          `open.er-api.com returned result=${String(payload.result)}`,
        );
      }
      const anchorBase =
        typeof payload.base_code === "string"
          ? payload.base_code.trim().toUpperCase()
          : "USD";
      return {
        anchorBase,
        rates: parseNumericRatesMap(payload.rates),
      };
    },
  },
  {
    name: "frankfurter-ecb",
    url: "https://api.frankfurter.dev/v1/latest?base=USD",
    parse(payload: unknown) {
      if (!isRecord(payload)) {
        throw new Error("Invalid Frankfurter API response");
      }
      const anchorBase =
        typeof payload.base === "string"
          ? payload.base.trim().toUpperCase()
          : "USD";
      return {
        anchorBase,
        rates: parseNumericRatesMap(payload.rates),
      };
    },
  },
];

export type BuildPairwiseRatesOptions = {
  /** Restrict generated pairs to this currency allowlist (defaults to MAJOR_EXCHANGE_RATE_CURRENCIES). */
  currencies?: Iterable<string>;
  /** Additional currency codes to include alongside the allowlist (e.g. a team's active currency). */
  extraCurrencies?: Iterable<string>;
  /** ISO timestamp applied to every generated row. */
  updatedAt?: string;
};

/**
 * Compute all pairwise exchange rates `(base -> target)` matching the database
 * lookup convention used by `packages/db/src/queries/exhange-rates.ts`,
 * `reports.ts`, `bank-accounts.ts`, and `02-post-push.sql`:
 *
 *   WHERE base = source_currency AND target = target_currency
 *   converted_amount = source_amount * rate
 *
 * Given `anchorRates[C]` = units of `C` per 1 unit of `anchorBase`:
 *   1 unit of `base` = `anchorRates[target] / anchorRates[base]` units of `target`.
 */
export function buildPairwiseExchangeRates(
  anchorBase: string,
  anchorRates: Record<string, number>,
  options: BuildPairwiseRatesOptions = {},
): ExchangeRateData[] {
  const normalizedAnchor = anchorBase.trim().toUpperCase();
  if (!ISO_CURRENCY_RE.test(normalizedAnchor)) {
    throw new Error(`Invalid anchor currency code: ${anchorBase}`);
  }

  const rateFromAnchor = new Map<string, number>();
  rateFromAnchor.set(normalizedAnchor, 1);

  for (const [code, value] of Object.entries(anchorRates)) {
    const normalized = code.trim().toUpperCase();
    if (
      ISO_CURRENCY_RE.test(normalized) &&
      typeof value === "number" &&
      Number.isFinite(value) &&
      value > 0
    ) {
      rateFromAnchor.set(normalized, value);
    }
  }

  const allowedSet = new Set<string>();
  const baseList = options.currencies ?? MAJOR_EXCHANGE_RATE_CURRENCIES;
  for (const code of baseList) {
    const normalized = code.trim().toUpperCase();
    if (ISO_CURRENCY_RE.test(normalized)) {
      allowedSet.add(normalized);
    }
  }
  if (options.extraCurrencies) {
    for (const code of options.extraCurrencies) {
      const normalized = code.trim().toUpperCase();
      if (ISO_CURRENCY_RE.test(normalized)) {
        allowedSet.add(normalized);
      }
    }
  }

  const activeCurrencies = [...rateFromAnchor.keys()]
    .filter((code) => allowedSet.size === 0 || allowedSet.has(code))
    .sort();

  const updatedAt = options.updatedAt ?? new Date().toISOString();
  const pairs: ExchangeRateData[] = [];

  for (const base of activeCurrencies) {
    const baseRate = rateFromAnchor.get(base)!;
    for (const target of activeCurrencies) {
      if (base === target) continue;

      const targetRate = rateFromAnchor.get(target)!;
      const rawRate = targetRate / baseRate;

      if (
        !Number.isFinite(rawRate) ||
        rawRate <= 0 ||
        rawRate > MAX_SAFE_RATE
      ) {
        continue;
      }

      const roundedRate = Math.round(rawRate * RATE_SCALE) / RATE_SCALE;
      if (
        !Number.isFinite(roundedRate) ||
        roundedRate <= 0 ||
        roundedRate > MAX_SAFE_RATE
      ) {
        continue;
      }

      pairs.push({
        base,
        target,
        rate: roundedRate,
        updatedAt,
      });
    }
  }

  return pairs;
}

export type FetchLatestExchangeRatesOptions = BuildPairwiseRatesOptions & {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  providers?: readonly FxProviderConfig[];
};

export type FetchLatestExchangeRatesResult = {
  provider: string;
  anchorBase: string;
  rates: ExchangeRateData[];
};

async function fetchProviderJson(
  url: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }

    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchLatestExchangeRates(
  options: FetchLatestExchangeRatesOptions = {},
): Promise<FetchLatestExchangeRatesResult> {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const providers = options.providers ?? DEFAULT_FX_PROVIDERS;

  const errors: string[] = [];

  for (const provider of providers) {
    try {
      const payload = await fetchProviderJson(provider.url, fetchFn, timeoutMs);
      const { anchorBase, rates: anchorRates } = provider.parse(payload);
      const rates = buildPairwiseExchangeRates(anchorBase, anchorRates, {
        currencies: options.currencies,
        extraCurrencies: options.extraCurrencies,
        updatedAt: options.updatedAt,
      });

      if (rates.length === 0) {
        throw new Error("No pairwise exchange rates could be generated");
      }

      return {
        provider: provider.name,
        anchorBase,
        rates,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${provider.name}: ${message}`);
      logger.warn("FX rate provider failed, trying next provider", {
        provider: provider.name,
        url: provider.url,
        error: message,
      });
    }
  }

  throw new Error(`All exchange rate providers failed (${errors.join("; ")})`);
}

export type SyncExchangeRatesOptions = FetchLatestExchangeRatesOptions & {
  upsertFn?: typeof upsertExchangeRates;
};

export type SyncExchangeRatesResult = {
  updated: number;
  provider: string;
};

export async function syncExchangeRates(
  db: Database,
  options: SyncExchangeRatesOptions = {},
): Promise<SyncExchangeRatesResult> {
  const { provider, rates } = await fetchLatestExchangeRates(options);
  const upsertFn = options.upsertFn ?? upsertExchangeRates;
  const { totalProcessed } = await upsertFn(db, { rates });

  logger.info("Synced daily exchange rates", {
    provider,
    updated: totalProcessed,
  });

  return {
    updated: totalProcessed,
    provider,
  };
}
