export type SelectableVaultDocument = {
  id: string;
  pathTokens?: string[] | null;
};

/**
 * Filter Vault documents by TanStack Table UUID-keyed rowSelection
 * and return non-empty storage paths ready for ZIP download.
 */
export function getSelectedDocumentPaths(
  documents: ReadonlyArray<SelectableVaultDocument>,
  rowSelection: Record<string, boolean>,
): string[] {
  return documents
    .filter((doc) => Boolean(rowSelection[doc.id]))
    .map((doc) => doc.pathTokens?.join("/") ?? "")
    .filter((path) => path.length > 0);
}
