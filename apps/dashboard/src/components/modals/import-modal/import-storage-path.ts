import { stripSpecialCharacters } from "@midday/utils";

export function buildImportStoragePath(
  teamId: string,
  originalFileName: string,
  nonce = crypto.randomUUID(),
) {
  const sourceFileName =
    stripSpecialCharacters(originalFileName) || "transactions.csv";

  return {
    sourceFileName,
    path: [teamId, "imports", `${nonce}-${sourceFileName}`],
  };
}
