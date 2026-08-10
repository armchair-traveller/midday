import * as chrono from "chrono-node";
import { format } from "date-fns";

/**
 * Validates if a date is actually valid (handles month lengths and leap years).
 * Creates a Date object and verifies the components match what was requested.
 */
function isValidDate(year: number, month: number, day: number): boolean {
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

/**
 * Formats a date string into YYYY-MM-DD format.
 * For ISO-format dates (YYYY-MM-DD...), extracts the date portion directly to preserve
 * the date in the original timezone (avoids UTC conversion shifting the date).
 * Falls back to chrono-node for other formats.
 */
export function formatDate(dateString: string): string | undefined {
  if (!dateString?.trim()) return undefined;

  const trimmed = dateString.trim();

  // Fast path: extract date directly from ISO-like formats (YYYY-MM-DD...)
  // This preserves the date in the source timezone instead of converting to UTC
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    // Validate the date is actually valid (handles month lengths and leap years)
    if (isValidDate(y, m, d)) {
      return `${year}-${month}-${day}`;
    }
    // Invalid ISO-format date (e.g., Feb 30), return undefined
    return undefined;
  }

  // Fallback: use chrono-node for other formats (Oct 1, 2025, 01/10/2025, etc.)
  const parsed = chrono.parseDate(trimmed);
  if (!parsed) return undefined;

  return format(parsed, "yyyy-MM-dd");
}

export function formatAmountValue({
  amount,
  inverted,
  currency,
}: {
  amount?: string | null;
  inverted?: boolean;
  currency?: string;
}) {
  // Handle undefined/empty amount (e.g. missing CSV column or empty cell)
  const trimmed = amount?.trim();
  if (trimmed === undefined || trimmed === "") {
    return NaN;
  }

  let value: number;

  // Handle special minus sign (−) by replacing with standard minus (-)
  const normalizedAmount = trimmed.replace(/−/g, "-");
  const commaIndex = normalizedAmount.lastIndexOf(",");
  const periodIndex = normalizedAmount.lastIndexOf(".");
  let currencyFractionDigits: number | undefined;

  if (currency) {
    try {
      currencyFractionDigits = new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits;
    } catch {
      // An invalid or non-ISO currency should not make an otherwise parseable
      // import fail. Fall back to the legacy decimal interpretation below.
    }
  }

  const normalizeWithDecimalSeparator = (separator: "," | ".") => {
    const decimalIndex = normalizedAmount.lastIndexOf(separator);
    const integerPart = normalizedAmount
      .slice(0, decimalIndex)
      .replace(/[.,]/g, "");
    const fractionalPart = normalizedAmount
      .slice(decimalIndex + 1)
      .replace(/[.,]/g, "");

    return `${integerPart}.${fractionalPart}`;
  };

  if (commaIndex >= 0 && periodIndex >= 0) {
    // When both separators are present, the rightmost one is the decimal mark.
    value = Number(
      normalizeWithDecimalSeparator(commaIndex > periodIndex ? "," : "."),
    );
  } else if (commaIndex >= 0 || periodIndex >= 0) {
    const separator = commaIndex >= 0 ? "," : ".";
    const parts = normalizedAmount.split(separator);
    const unsignedInteger = parts[0]?.replace(/^[+-]/, "") ?? "";
    const fractionalPart = parts.at(-1) ?? "";
    const isSingleAmbiguousGroup =
      parts.length === 2 &&
      /^\d{3}$/.test(fractionalPart) &&
      currencyFractionDigits !== undefined &&
      fractionalPart.length > currencyFractionDigits;
    // Repeated separators are unambiguous grouping when every group has three
    // digits. A lone three-digit group is resolved using the selected
    // currency: USD `1,234` is grouping, while KWD `1,234` is decimal. When no
    // currency is known, preserve the importer's legacy decimal behavior.
    const permitsGrouping = parts.length > 2 || isSingleAmbiguousGroup;
    const isGroupingOnly =
      permitsGrouping &&
      unsignedInteger !== "0" &&
      /^\d{1,3}$/.test(unsignedInteger) &&
      parts.slice(1).every((part) => /^\d{3}$/.test(part));

    value = Number(
      isGroupingOnly
        ? parts.join("")
        : normalizeWithDecimalSeparator(separator),
    );
  } else {
    value = Number(normalizedAmount);
  }

  if (inverted) {
    return +(value * -1);
  }

  return value;
}
