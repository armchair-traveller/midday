export const SECONDS_PER_DAY = 86_400;

export const EXPORT_SHARE_OPTIONS = [
  {
    label: "Expire in 1 week",
    expireIn: 7 * SECONDS_PER_DAY,
  },
  {
    label: "Expire in 1 month",
    expireIn: 30 * SECONDS_PER_DAY,
  },
  {
    label: "Expire in 1 year",
    expireIn: 365 * SECONDS_PER_DAY,
  },
] as const;

export type ExportResult = {
  filePath?: string | string[];
  fullPath: string;
  fileName: string;
  totalItems?: number;
};

export function extractExportResult(result: unknown): ExportResult | undefined {
  if (!result || typeof result !== "object") {
    return undefined;
  }

  const record = result as Record<string, unknown>;
  const fullPath =
    typeof record.fullPath === "string" && record.fullPath.trim().length > 0
      ? record.fullPath
      : undefined;

  if (!fullPath) {
    return undefined;
  }

  const fileName =
    typeof record.fileName === "string" && record.fileName.trim().length > 0
      ? record.fileName
      : (fullPath.split("/").pop() ?? "export");

  const totalItems =
    typeof record.totalItems === "number" ? record.totalItems : undefined;

  const filePath =
    typeof record.filePath === "string" || Array.isArray(record.filePath)
      ? (record.filePath as string | string[])
      : undefined;

  return {
    fullPath,
    fileName,
    totalItems,
    filePath,
  };
}
