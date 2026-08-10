import { createHash } from "node:crypto";
import { capitalCase } from "change-case";
import type { Transaction } from "./types";
import { formatAmountValue, formatDate } from "./utils";

function normalizeFingerprintValue(value?: string) {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

export type TransactionFingerprintOccurrences = Map<string, number>;

function buildDeterministicInternalId({
  transaction,
  normalizedDescription,
  normalizedCounterparty,
  formattedDate,
  formattedAmount,
  fingerprintOccurrences,
}: {
  transaction: Transaction;
  normalizedDescription?: string;
  normalizedCounterparty?: string;
  formattedDate?: string;
  formattedAmount: number;
  fingerprintOccurrences?: TransactionFingerprintOccurrences;
}) {
  const fingerprint = [
    normalizeFingerprintValue(transaction.bankAccountId),
    normalizeFingerprintValue(formattedDate),
    String(formattedAmount),
    normalizeFingerprintValue(transaction.currency.toUpperCase()),
    normalizeFingerprintValue(normalizedDescription),
    normalizeFingerprintValue(normalizedCounterparty),
  ].join("|");

  const baseHash = createHash("sha256")
    .update(fingerprint)
    .digest("hex")
    .slice(0, 24);
  const occurrence = fingerprintOccurrences?.get(fingerprint) ?? 0;

  fingerprintOccurrences?.set(fingerprint, occurrence + 1);

  // Retain the original ID for the first occurrence. Later identical rows get
  // stable IDs without making their identity depend on CSV chunk boundaries.
  const hash =
    occurrence === 0
      ? baseHash
      : createHash("sha256")
          .update(`${baseHash}:${occurrence}`)
          .digest("hex")
          .slice(0, 24);

  return `${transaction.teamId}_${hash}`;
}

export function transform({
  transaction,
  inverted,
  fingerprintOccurrences,
}: {
  transaction: Transaction;
  inverted: boolean;
  fingerprintOccurrences?: TransactionFingerprintOccurrences;
}) {
  const normalizedDescription = transaction.description?.trim();
  const normalizedCounterparty = transaction.counterparty?.trim();
  const formattedDate = formatDate(transaction.date);
  const formattedAmount = formatAmountValue({
    amount: transaction.amount,
    inverted,
    currency: transaction.currency,
  });

  return {
    internal_id: buildDeterministicInternalId({
      transaction,
      normalizedDescription,
      normalizedCounterparty,
      formattedDate,
      formattedAmount,
      fingerprintOccurrences,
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
    category_slug:
      formatAmountValue({
        amount: transaction.amount,
        inverted,
        currency: transaction.currency,
      }) > 0
        ? "income"
        : null,
    bank_account_id: transaction.bankAccountId,
    currency: transaction.currency.toUpperCase(),
    notified: true,
  };
}
