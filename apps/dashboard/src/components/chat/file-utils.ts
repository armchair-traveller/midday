import type { FileUIPart } from "ai";

// 3 MB raw cap keeps base64-encoded JSON payloads safely under Vercel's 4.5 MB body limit.
export const MAX_CHAT_ATTACHMENT_SIZE = 3 * 1024 * 1024;
export const MAX_CHAT_TOTAL_ATTACHMENT_SIZE = 3 * 1024 * 1024;

export const ALLOWED_CHAT_ATTACHMENT_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

export const ACCEPTED_CHAT_ATTACHMENT_TYPES =
  "image/png,image/jpeg,image/webp,image/gif,application/pdf";

export function totalChatAttachmentBytes(files: File[]): number {
  return files.reduce((sum, file) => sum + file.size, 0);
}

export function validateChatFiles(
  incoming: File[],
  existing: File[] = [],
): { accepted: File[]; errors: string[] } {
  const accepted: File[] = [];
  const errors: string[] = [];
  let runningTotal = totalChatAttachmentBytes(existing);

  for (const file of incoming) {
    const normalizedType = file.type.trim().toLowerCase();
    if (!ALLOWED_CHAT_ATTACHMENT_TYPES.has(normalizedType)) {
      errors.push(
        `"${file.name}" is not a supported format. Attach PNG, JPEG, WebP, GIF, or PDF files.`,
      );
      continue;
    }

    if (file.size === 0) {
      errors.push(`"${file.name}" is empty.`);
      continue;
    }

    if (file.size > MAX_CHAT_ATTACHMENT_SIZE) {
      errors.push(`"${file.name}" exceeds the 3 MB per-file attachment limit.`);
      continue;
    }

    if (runningTotal + file.size > MAX_CHAT_TOTAL_ATTACHMENT_SIZE) {
      errors.push(
        `Adding "${file.name}" exceeds the 3 MB total attachment limit per message.`,
      );
      continue;
    }

    runningTotal += file.size;
    accepted.push(file);
  }

  return { accepted, errors };
}

export function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export async function filesToUIParts(files: File[]): Promise<FileUIPart[]> {
  return Promise.all(
    files.map(async (file) => ({
      type: "file" as const,
      mediaType: file.type,
      filename: file.name,
      url: await readFileAsDataURL(file),
    })),
  );
}
