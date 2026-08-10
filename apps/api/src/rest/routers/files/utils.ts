import { validateStoragePath } from "@midday/utils/storage-path";
import { HTTPException } from "hono/http-exception";

/**
 * Normalize and validate file path
 * Extracts teamId from path and validates format
 */
export function normalizeAndValidatePath(filePath: string): {
  normalizedPath: string;
  pathTeamId: string;
  pathArray: string[];
} {
  // Normalize path
  const normalizedPath = filePath.startsWith("vault/")
    ? filePath.substring("vault/".length)
    : filePath;

  const pathParts = normalizedPath.split("/");
  const pathTeamId = pathParts[0];
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!pathTeamId || !uuidRegex.test(pathTeamId)) {
    throw new HTTPException(400, {
      message:
        "Invalid file path format. Path must start with a valid teamId UUID.",
    });
  }

  try {
    validateStoragePath(pathParts, pathTeamId);
  } catch {
    throw new HTTPException(400, {
      message: "Invalid or unsafe file path.",
    });
  }

  return {
    normalizedPath: pathParts.join("/"),
    pathTeamId,
    pathArray: pathParts,
  };
}

/**
 * Get content type from filename extension
 */
export function getContentTypeFromFilename(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase();
  const contentTypes: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    txt: "text/plain",
    csv: "text/csv",
    json: "application/json",
    xml: "application/xml",
    zip: "application/zip",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
  return contentTypes[ext || ""] || "application/octet-stream";
}

/**
 * File-key authorization is revalidated on every request. Protected file
 * responses therefore cannot be stored in shared or browser caches after a
 * user's membership is revoked.
 */
export function getProtectedFileHeaders(
  contentType: string,
): Record<string, string> {
  return {
    "Content-Type": contentType,
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cache-Control": "private, no-store, max-age=0",
  };
}
