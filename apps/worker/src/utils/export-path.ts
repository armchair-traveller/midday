type ExportPathOptions = {
  prefix: "export" | "team-export";
  jobId?: string;
};

function encodeJobId(jobId: string | undefined): string {
  if (!jobId) {
    throw new Error("Export job must have an id");
  }

  // Base64url is deterministic, path-safe, and does not collapse distinct job
  // IDs the way lossy character replacement or truncation would.
  return Buffer.from(jobId, "utf8").toString("base64url");
}

/**
 * Allocate one storage object per BullMQ job. BullMQ keeps the job id stable
 * across attempts, so a retry targets the same object while distinct jobs keep
 * distinct identities.
 */
export function createExportFileIdentity({
  prefix,
  jobId,
}: ExportPathOptions): { filePath: string; fileName: string } {
  const filePath = `${prefix}-job-${encodeJobId(jobId)}`;

  return { filePath, fileName: `${filePath}.zip` };
}
