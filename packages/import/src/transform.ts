import { createHash } from "node:crypto";
import { capitalCase } from "change-case";
import type { Transaction } from "./types";
import { formatAmountValue, formatDate } from "./utils";

function normalizeFingerprintValue(value?: string) {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function buildTransactionFingerprint({
  transaction,
  normalizedDescription,
  normalizedCounterparty,
  formattedDate,
  formattedAmount,
}: {
  transaction: Transaction;
  normalizedDescription?: string;
  normalizedCounterparty?: string;
  formattedDate?: string;
  formattedAmount: number;
}) {
  return [
    normalizeFingerprintValue(transaction.bankAccountId),
    normalizeFingerprintValue(formattedDate),
    String(formattedAmount),
    normalizeFingerprintValue(transaction.currency.toUpperCase()),
    normalizeFingerprintValue(normalizedDescription),
    normalizeFingerprintValue(normalizedCounterparty),
  ].join("|");
}

function buildDeterministicInternalId({
  teamId,
  fingerprint,
  occurrenceIndex = 0,
}: {
  teamId: string;
  fingerprint: string;
  occurrenceIndex?: number;
}) {
  const hash = createHash("sha256")
    .update(`${fingerprint}|#${occurrenceIndex}`)
    .digest("hex")
    .slice(0, 24);

  return `${teamId}_${hash}`;
}

export function transform({
  transaction,
  inverted,
  occurrenceIndex = 0,
}: {
  transaction: Transaction;
  inverted: boolean;
  occurrenceIndex?: number;
}) {
  const normalizedDescription = transaction.description?.trim();
  const normalizedCounterparty = transaction.counterparty?.trim();
  const formattedDate = formatDate(transaction.date);
  const formattedAmount = formatAmountValue({
    amount: transaction.amount,
    inverted,
  });

  const fingerprint = buildTransactionFingerprint({
    transaction,
    normalizedDescription,
    normalizedCounterparty,
    formattedDate,
    formattedAmount,
  });

  return {
    internal_id: buildDeterministicInternalId({
      teamId: transaction.teamId,
      fingerprint,
      occurrenceIndex,
    }),
    team_id: transaction.teamId,
    status: "posted",
    method: "other",
    date: formattedDate,
    amount: formattedAmount,
    name: capitalCase(
      normalizedDescription || normalizedCounterparty || "Transaction",
    ),
    counterparty_name: normalizedCounterparty
      ? capitalCase(normalizedCounterparty)
      : null,
    manual: true,
    category_slug: formattedAmount > 0 ? "income" : null,
    bank_account_id: transaction.bankAccountId,
    currency: transaction.currency.toUpperCase(),
    notified: true,
  };
}

/**
 * Transforms a batch of mapped CSV transactions while assigning a per-fingerprint
 * occurrence index (`#0`, `#1`, ...) so identical legitimate same-day transactions
 * in one CSV receive unique `internal_id`s, while re-importing the exact same CSV
 * remains deterministic and idempotent.
 */
export function transformTransactions(
  transactions: Transaction[],
  inverted: boolean,
) {
  const seenCounts = new Map<string, number>();

  return transactions.map((transaction) => {
    const normalizedDescription = transaction.description?.trim();
    const normalizedCounterparty = transaction.counterparty?.trim();
    const formattedDate = formatDate(transaction.date);
    const formattedAmount = formatAmountValue({
      amount: transaction.amount,
      inverted,
    });

    const fingerprint = buildTransactionFingerprint({
      transaction,
      normalizedDescription,
      normalizedCounterparty,
      formattedDate,
      formattedAmount,
    });

    const occurrenceIndex = seenCounts.get(fingerprint) ?? 0;
    seenCounts.set(fingerprint, occurrenceIndex + 1);

    return {
      internal_id: buildDeterministicInternalId({
        teamId: transaction.teamId,
        fingerprint,
        occurrenceIndex,
      }),
      team_id: transaction.teamId,
      status: "posted",
      method: "other",
      date: formattedDate,
      amount: formattedAmount,
      name: capitalCase(
        normalizedDescription || normalizedCounterparty || "Transaction",
      ),
      counterparty_name: normalizedCounterparty
        ? capitalCase(normalizedCounterparty)
        : null,
      manual: true,
      category_slug: formattedAmount > 0 ? "income" : null,
      bank_account_id: transaction.bankAccountId,
      currency: transaction.currency.toUpperCase(),
      notified: true,
    };
  });
}

/**
 * Derives the latest account balance across all mapped CSV rows by most recent
 * transaction date, using the CSV's chronological direction (ascending vs descending)
 * to break same-day ties accurately.
 */
export function deriveLatestBalanceFromTransactions(
  transactions: Pick<Transaction, "date" | "balance">[],
): number | undefined {
  const validRows: Array<{ date: string; balance: number; index: number }> = [];

  for (let i = 0; i < transactions.length; i++) {
    const row = transactions[i];
    if (!row?.balance) continue;

    const parsedDate = formatDate(row.date);
    if (!parsedDate) continue;

    const parsedBalance = formatAmountValue({ amount: row.balance });
    if (!Number.isFinite(parsedBalance)) continue;

    validRows.push({ date: parsedDate, balance: parsedBalance, index: i });
  }

  if (validRows.length === 0) {
    return undefined;
  }

  // Determine chronological order across the CSV (ascending = oldest-first, descending = newest-first)
  const firstDate = validRows[0]!.date;
  const lastDate = validRows[validRows.length - 1]!.date;
  const isAscending = lastDate.localeCompare(firstDate) > 0;

  let latest = validRows[0]!;
  for (let i = 1; i < validRows.length; i++) {
    const candidate = validRows[i]!;
    const cmp = candidate.date.localeCompare(latest.date);
    if (cmp > 0 || (cmp === 0 && isAscending)) {
      latest = candidate;
    }
  }

  return latest.balance;
}
