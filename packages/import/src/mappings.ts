import type { Transaction } from "./types";

function getMappedCellValue(
  row: Record<string, string>,
  columnName: string,
): string | undefined {
  if (Object.hasOwn(row, columnName)) {
    return row[columnName];
  }

  const trimmed = columnName.trim();
  if (Object.hasOwn(row, trimmed)) {
    return row[trimmed];
  }

  return undefined;
}

export const mapTransactions = (
  data: Record<string, string>[],
  mappings: Record<string, string>,
  currency: string,
  teamId: string,
  bankAccountId: string,
): Transaction[] => {
  const activeMappings = Object.entries(mappings).filter(
    ([_, value]) =>
      typeof value === "string" &&
      value.trim().length > 0 &&
      value.trim() !== "None",
  );

  return data.map((row) => ({
    ...(Object.fromEntries(
      activeMappings.map(([key, value]) => [
        key,
        getMappedCellValue(row, value),
      ]),
    ) as Transaction),
    currency,
    teamId,
    bankAccountId,
  }));
};
