import { formatAmountValue, formatDate } from "@midday/import";

type MappedBalanceRow = {
  date?: string;
  balance?: string;
};

export type ImportBalanceState = {
  firstValidDate?: string;
  lastValidDate?: string;
  latest?: {
    date: string;
    firstBalance: number;
    lastBalance: number;
  };
};

export type LatestImportBalance = {
  date: string;
  balance: number;
};

export function updateImportBalanceState(
  rows: MappedBalanceRow[],
  current: ImportBalanceState = {},
  currency?: string,
) {
  const state: ImportBalanceState = {
    ...current,
    ...(current.latest && { latest: { ...current.latest } }),
  };

  for (const row of rows) {
    const date = formatDate(row.date ?? "");

    if (!date) {
      continue;
    }

    state.firstValidDate ??= date;
    state.lastValidDate = date;

    const balance = formatAmountValue({ amount: row.balance, currency });
    if (!Number.isFinite(balance)) {
      continue;
    }

    if (!state.latest || date > state.latest.date) {
      state.latest = {
        date,
        firstBalance: balance,
        lastBalance: balance,
      };
    } else if (date === state.latest.date) {
      state.latest.lastBalance = balance;
    }
  }

  return state;
}

export function getLatestImportBalance(
  state: ImportBalanceState,
): LatestImportBalance | undefined {
  if (!state.latest) {
    return undefined;
  }

  const ascending =
    state.firstValidDate !== undefined &&
    state.lastValidDate !== undefined &&
    state.lastValidDate > state.firstValidDate;

  // A single-date file has no ordering signal. Keep the first finite balance,
  // matching the previous deterministic behavior and the common newest-first
  // statement convention. Ascending files use the last balance on the latest
  // day; descending files use the first.
  return {
    date: state.latest.date,
    balance: ascending ? state.latest.lastBalance : state.latest.firstBalance,
  };
}

type ManualImportAccountUpdateParams = {
  manual: boolean;
  currency: string;
  balance?: number;
};

export function getManualImportAccountUpdate({
  manual,
  currency,
  balance,
}: ManualImportAccountUpdateParams) {
  if (!manual) {
    return null;
  }

  return {
    currency,
    ...(Number.isFinite(balance) && { balance }),
  };
}
