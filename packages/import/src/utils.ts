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

const SPACE_CHARS = "[\\s\\u00A0\\u202F\\u2009\\u2007\\uFEFF]";
const OUTER_SPACE_RE = new RegExp(`^${SPACE_CHARS}+|${SPACE_CHARS}+$`, "g");
const UNICODE_MINUS_RE = /[−–—﹣－]/g;
const THOUSANDS_SPACE_OR_APOSTROPHE_RE = /[ \u00A0\u202F\u2009\u2007'\u2019]/;

// Leading or trailing currency token:
// - Unicode currency symbol (\p{Sc}) with optional 1–2 ASCII letters prefix (US$, CA$, HK$, A$, R$, etc.)
// - 3-letter uppercase ISO 4217 code (USD, EUR, GBP, BHD, KWD, SEK, etc.)
// - Common non-symbol currency abbreviations (kr, kr., zł, Kč, Ft, Fr., SFr., Rs., RM, Rp, lei, лв., TL)
const CURRENCY_TOKEN =
  "(?:[A-Za-z]{1,2}\\p{Sc}|\\p{Sc}|[A-Z]{3}|kr\\.?|zł|Kč|Ft|S?Fr\\.?|Rs\\.?|RM|Rp|lei|лв\\.?|TL)";
const LEADING_CURRENCY_RE = new RegExp(
  `^${CURRENCY_TOKEN}(?:${SPACE_CHARS}+|(?=[\\d.,(+-]))`,
  "u",
);
const TRAILING_CURRENCY_RE = new RegExp(
  `(?:${SPACE_CHARS}+|(?<=[\\d.,)+-]))${CURRENCY_TOKEN}$`,
  "u",
);

function trimSpaces(value: string): string {
  return value.replace(OUTER_SPACE_RE, "");
}

function stripOuterCurrency(
  value: string,
  allowLeading = true,
  allowTrailing = true,
): {
  stripped: string;
  removedLeading: boolean;
  removedTrailing: boolean;
} {
  let current = trimSpaces(value);
  let removedLeading = false;
  let removedTrailing = false;

  if (allowLeading) {
    const afterLeading = current.replace(LEADING_CURRENCY_RE, "");
    if (afterLeading !== current) {
      current = trimSpaces(afterLeading);
      removedLeading = true;
    }
  }

  if (allowTrailing) {
    const afterTrailing = current.replace(TRAILING_CURRENCY_RE, "");
    if (afterTrailing !== current) {
      current = trimSpaces(afterTrailing);
      removedTrailing = true;
    }
  }

  return { stripped: current, removedLeading, removedTrailing };
}

function stripThousandsSpacesAndApostrophes(value: string): {
  cleaned: string;
  hadGrouping: boolean;
  valid: boolean;
} {
  if (!THOUSANDS_SPACE_OR_APOSTROPHE_RE.test(value)) {
    return { cleaned: value, hadGrouping: false, valid: true };
  }

  // Spaces/apostrophes are only valid as thousands separators in the integer portion
  // before any decimal separator, with 3-digit groups following each separator.
  const sepRe = /[ \u00A0\u202F\u2009\u2007'\u2019]/g;
  const validGroupRe =
    /^\d{1,3}(?:[ \u00A0\u202F\u2009\u2007'\u2019]\d{3})+(?:[.,]\d+)?$/;

  if (!validGroupRe.test(value)) {
    return { cleaned: value, hadGrouping: true, valid: false };
  }

  return {
    cleaned: value.replace(sepRe, ""),
    hadGrouping: true,
    valid: true,
  };
}

function parseUnsignedNumericCore(
  rawCore: string,
  hadSpaceOrApostropheGrouping: boolean,
): number {
  if (!rawCore || !/\d/.test(rawCore)) {
    return Number.NaN;
  }

  // Only digits, dots, and commas may remain here.
  if (!/^[\d.,]+$/.test(rawCore)) {
    return Number.NaN;
  }

  // Must end with a digit (rejects "123," or "123.")
  if (!/\d$/.test(rawCore)) {
    return Number.NaN;
  }

  const hasDot = rawCore.includes(".");
  const hasComma = rawCore.includes(",");

  // Case 1: Plain integer
  if (!hasDot && !hasComma) {
    return Number(rawCore);
  }

  // Case 2: Both "." and "," present — the last separator is the decimal separator
  if (hasDot && hasComma) {
    const lastDot = rawCore.lastIndexOf(".");
    const lastComma = rawCore.lastIndexOf(",");

    if (lastDot > lastComma) {
      // US/UK/Indian format: e.g. 1,234.56, 1,000,000.00, 1,234.567, 1,00,000.50
      // Only a single decimal dot is allowed
      if (rawCore.indexOf(".") !== lastDot) {
        return Number.NaN;
      }
      const intPart = rawCore.slice(0, lastDot);
      const fracPart = rawCore.slice(lastDot + 1);
      if (!fracPart || !/^\d+$/.test(fracPart)) {
        return Number.NaN;
      }
      const commaGroups = intPart.split(",");
      if (
        commaGroups.some((g) => g.length === 0) ||
        commaGroups[commaGroups.length - 1]!.length !== 3 ||
        commaGroups.slice(1, -1).some((g) => g.length < 2 || g.length > 3)
      ) {
        return Number.NaN;
      }
      return Number(`${commaGroups.join("")}.${fracPart}`);
    }

    // EU format: e.g. 1.234,56, 1.000.000,00, 1.234,567
    // Only a single decimal comma is allowed
    if (rawCore.indexOf(",") !== lastComma) {
      return Number.NaN;
    }
    const intPart = rawCore.slice(0, lastComma);
    const fracPart = rawCore.slice(lastComma + 1);
    if (!fracPart || !/^\d+$/.test(fracPart)) {
      return Number.NaN;
    }
    const dotGroups = intPart.split(".");
    if (
      dotGroups.some((g) => g.length === 0) ||
      dotGroups.slice(1).some((g) => g.length !== 3)
    ) {
      return Number.NaN;
    }
    return Number(`${dotGroups.join("")}.${fracPart}`);
  }

  // Case 3: Only "," present
  if (hasComma) {
    const parts = rawCore.split(",");

    if (parts.length > 2) {
      // Multiple commas: thousands separators (e.g. 1,000,000 or 1,00,000)
      if (
        parts.some((p) => p.length === 0) ||
        parts[parts.length - 1]!.length !== 3 ||
        parts.slice(1, -1).some((p) => p.length < 2 || p.length > 3)
      ) {
        return Number.NaN;
      }
      return Number(parts.join(""));
    }

    const [intPart, fracPart] = parts as [string, string];
    if (!fracPart) {
      return Number.NaN;
    }

    // Single comma with 3 trailing digits:
    // - If space/apostrophe grouping was already used (e.g. "1 234,567"), comma is decimal
    // - If integer part is "0" (e.g. "0,125") or empty (",500") or >3 digits ("1234,567"), comma is decimal
    // - Otherwise (e.g. "1,234", "10,000", "100,000"), comma is a thousands separator
    if (
      fracPart.length === 3 &&
      !hadSpaceOrApostropheGrouping &&
      intPart.length >= 1 &&
      intPart.length <= 3 &&
      intPart !== "0"
    ) {
      return Number(`${intPart}${fracPart}`);
    }

    return Number(`${intPart || "0"}.${fracPart}`);
  }

  // Case 4: Only "." present
  const parts = rawCore.split(".");

  if (parts.length > 2) {
    const first = parts[0]!;
    const middle = parts.slice(1, -1);
    const last = parts[parts.length - 1]!;

    if (!first || parts.some((p) => p.length === 0)) {
      return Number.NaN;
    }

    // All groups after first have 3 digits -> thousands separators (e.g. 1.000.000)
    if (middle.every((p) => p.length === 3) && last.length === 3) {
      return Number(parts.join(""));
    }

    // Legacy dotted thousands + 1-2 decimal digits (e.g. 1.234.56)
    if (
      middle.every((p) => p.length === 3) &&
      (last.length === 1 || last.length === 2)
    ) {
      return Number(`${first}${middle.join("")}.${last}`);
    }

    return Number.NaN;
  }

  // Single "." -> standard decimal separator (handles 2-decimal, 3-decimal BHD/KWD like 12.345, etc.)
  const [intPart, fracPart] = parts as [string, string];
  if (!fracPart) {
    return Number.NaN;
  }
  return Number(`${intPart || "0"}.${fracPart}`);
}

export function formatAmountValue({
  amount,
  inverted,
}: {
  amount?: string | null;
  inverted?: boolean;
}): number {
  if (amount === undefined || amount === null) {
    return Number.NaN;
  }

  let current = trimSpaces(amount).replace(UNICODE_MINUS_RE, "-");
  if (!current) {
    return Number.NaN;
  }

  let isNegative = false;
  let hasSign = false;

  // Strip outer currency token if present (e.g. "$ (1,234.56)", "USD -45.00", "45,00 €")
  const firstCurrencyStrip = stripOuterCurrency(current);
  current = firstCurrencyStrip.stripped;

  // Handle accounting negatives: "(1,234.56)", "($1,234.56)"
  if (current.startsWith("(") || current.endsWith(")")) {
    if (!current.startsWith("(") || !current.endsWith(")")) {
      return Number.NaN;
    }
    current = trimSpaces(current.slice(1, -1));
    isNegative = true;
    hasSign = true;
    // Reject nested parentheses like "((100))"
    if (current.includes("(") || current.includes(")")) {
      return Number.NaN;
    }
  }

  // Strip leading or trailing +/- sign (at most one sign total)
  if (current.startsWith("-") || current.startsWith("+")) {
    if (hasSign) {
      return Number.NaN;
    }
    isNegative = current.startsWith("-");
    hasSign = true;
    current = trimSpaces(current.slice(1));
  } else if (current.endsWith("-") || current.endsWith("+")) {
    if (hasSign) {
      return Number.NaN;
    }
    isNegative = current.endsWith("-");
    hasSign = true;
    current = trimSpaces(current.slice(0, -1));
  }

  // Strip currency token inside sign/parentheses (e.g. "-$45.00", "($1,234.56)", "-$1,234.56 USD")
  if (
    !firstCurrencyStrip.removedLeading ||
    !firstCurrencyStrip.removedTrailing
  ) {
    const innerCurrencyStrip = stripOuterCurrency(
      current,
      !firstCurrencyStrip.removedLeading,
      !firstCurrencyStrip.removedTrailing,
    );
    current = innerCurrencyStrip.stripped;
  }

  // Reject any remaining stray signs or parentheses.
  if (/[()+-]/.test(current)) {
    return Number.NaN;
  }

  const { cleaned, hadGrouping, valid } =
    stripThousandsSpacesAndApostrophes(current);
  if (!valid) {
    return Number.NaN;
  }

  const parsed = parseUnsignedNumericCore(cleaned, hadGrouping);
  if (!Number.isFinite(parsed)) {
    return Number.NaN;
  }

  const signed = isNegative && parsed !== 0 ? -parsed : parsed;

  if (inverted) {
    return +(signed * -1);
  }

  return signed;
}
