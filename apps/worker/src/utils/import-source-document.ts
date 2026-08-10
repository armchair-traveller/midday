import type { Database } from "@midday/db/client";
import { updateDocumentByPath } from "@midday/db/queries";
import type { JobInfo } from "../types/queue-config";

export type ImportSourceDocument = {
  filePath: string[];
  sourceFileName?: string;
  teamId: string;
};

type ImportSourceDocumentStatus = "processing" | "completed" | "failed";

type UpdateDocument = typeof updateDocumentByPath;

export async function updateImportSourceDocumentStatus(
  db: Database,
  source: ImportSourceDocument,
  processingStatus: ImportSourceDocumentStatus,
  updateDocument: UpdateDocument = updateDocumentByPath,
) {
  const title =
    source.sourceFileName ??
    (processingStatus === "completed" ? source.filePath.at(-1) : undefined);

  return updateDocument(db, {
    pathTokens: source.filePath,
    teamId: source.teamId,
    ...(title && { title }),
    ...(processingStatus === "completed" && {
      summary: "Transaction import source",
    }),
    processingStatus,
  });
}

export function getExhaustedImportSource(
  job: JobInfo,
): ImportSourceDocument | null {
  if (job.name !== "import-transactions") {
    return null;
  }

  const attempts = job.opts?.attempts;
  const isFinalAttempt =
    job.attemptsMade !== undefined &&
    attempts !== undefined &&
    job.attemptsMade >= attempts;

  if (!isFinalAttempt) {
    return null;
  }

  const data = job.data as {
    filePath?: unknown;
    sourceFileName?: unknown;
    teamId?: unknown;
  };

  if (
    !Array.isArray(data.filePath) ||
    !data.filePath.every(
      (token): token is string => typeof token === "string",
    ) ||
    typeof data.teamId !== "string"
  ) {
    return null;
  }

  return {
    filePath: data.filePath,
    ...(typeof data.sourceFileName === "string" && {
      sourceFileName: data.sourceFileName,
    }),
    teamId: data.teamId,
  };
}
