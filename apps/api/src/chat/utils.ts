import { generateStructuredObject, isAIConfigured } from "@midday/ai";
import type {
  FilePart,
  ImagePart,
  ModelMessage,
  UIMessageStreamWriter,
} from "ai";
import { z } from "zod";

// 3 MB raw cap keeps base64-encoded JSON payloads safely under Vercel's 4.5 MB body limit.
export const MAX_CHAT_ATTACHMENT_BYTES = 3 * 1024 * 1024;
export const MAX_CHAT_TOTAL_ATTACHMENT_BYTES = 3 * 1024 * 1024;

export const ALLOWED_CHAT_ATTACHMENT_MEDIA_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

type UIMessage = {
  role: string;
  parts?: { type: string; text?: string }[];
  content?: string;
};

function userMessageText(m: UIMessage): string {
  return Array.isArray(m.parts)
    ? m.parts
        .filter((p) => p.type === "text")
        .map((p) => p.text ?? "")
        .join("")
    : typeof m.content === "string"
      ? m.content
      : "";
}

export function normalizeAttachmentMediaType(
  mediaType: string | undefined | null,
): string | null {
  if (!mediaType) return null;
  const base = mediaType.split(";")[0]?.trim().toLowerCase();
  if (!base) return null;
  if (base === "image/jpg") return "image/jpeg";
  return base;
}

type DecodedDataUrlResult =
  | { ok: true; data: Uint8Array; mediaType: string }
  | {
      ok: false;
      reason: "not_data_url" | "invalid_encoding" | "empty" | "oversized";
    };

function decodeBase64DataUrl(
  rawUrl: string,
  maxBytes: number,
): DecodedDataUrlResult {
  if (!rawUrl.toLowerCase().startsWith("data:")) {
    return { ok: false, reason: "not_data_url" };
  }

  const commaIdx = rawUrl.indexOf(",");
  if (commaIdx === -1) {
    return { ok: false, reason: "invalid_encoding" };
  }

  const header = rawUrl.slice(5, commaIdx);
  const headerSegments = header
    .split(";")
    .map((segment) => segment.trim().toLowerCase());
  const isBase64 = headerSegments.includes("base64");
  if (!isBase64) {
    return { ok: false, reason: "invalid_encoding" };
  }

  const mediaType =
    normalizeAttachmentMediaType(headerSegments[0]) ??
    "application/octet-stream";

  const body = rawUrl.slice(commaIdx + 1).replace(/\s+/g, "");
  if (
    body.length === 0 ||
    body.length % 4 !== 0 ||
    !BASE64_PATTERN.test(body)
  ) {
    return { ok: false, reason: "invalid_encoding" };
  }

  const padding = body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0;
  const estimatedBytes = (body.length * 3) / 4 - padding;
  if (estimatedBytes <= 0) {
    return { ok: false, reason: "empty" };
  }
  if (estimatedBytes > maxBytes) {
    return { ok: false, reason: "oversized" };
  }

  const buffer = Buffer.from(body, "base64");
  const bytes = new Uint8Array(
    buffer.buffer,
    buffer.byteOffset,
    buffer.byteLength,
  );
  if (bytes.byteLength === 0) {
    return { ok: false, reason: "empty" };
  }
  if (bytes.byteLength > maxBytes) {
    return { ok: false, reason: "oversized" };
  }

  return { ok: true, data: bytes, mediaType };
}

/**
 * Decode a base64 `data:` URL into raw bytes + normalized media type.
 * Returns `null` for non-data URLs, malformed base64, or payloads exceeding `maxBytes`.
 */
export function decodeDataUrl(
  url: URL | string,
  maxBytes = MAX_CHAT_ATTACHMENT_BYTES,
): { data: Uint8Array; mediaType: string } | null {
  const rawUrl = typeof url === "string" ? url : url.href;
  const decoded = decodeBase64DataUrl(rawUrl, maxBytes);
  return decoded.ok
    ? { data: decoded.data, mediaType: decoded.mediaType }
    : null;
}

type ExtractedAttachmentSource =
  | { kind: "data-url"; rawUrl: string }
  | { kind: "bytes"; bytes: Uint8Array }
  | { kind: "rejected"; reason: string };

function toBytes(value: Uint8Array | ArrayBuffer): Uint8Array {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

function extractFilePartSource(part: FilePart): ExtractedAttachmentSource {
  const data = part.data;

  if (data instanceof URL) {
    return data.protocol === "data:"
      ? { kind: "data-url", rawUrl: data.href }
      : { kind: "rejected", reason: "external file URLs are not supported" };
  }

  if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
    return { kind: "bytes", bytes: toBytes(data) };
  }

  if (typeof data === "string") {
    return data.toLowerCase().startsWith("data:")
      ? { kind: "data-url", rawUrl: data }
      : { kind: "rejected", reason: "file data must be a valid data URL" };
  }

  if (typeof data === "object" && data !== null && "type" in data) {
    if (data.type === "url") {
      return data.url.protocol === "data:"
        ? { kind: "data-url", rawUrl: data.url.href }
        : { kind: "rejected", reason: "external file URLs are not supported" };
    }

    if (data.type === "data") {
      if (data.data instanceof Uint8Array || data.data instanceof ArrayBuffer) {
        return { kind: "bytes", bytes: toBytes(data.data) };
      }
      if (typeof data.data === "string") {
        if (data.data.toLowerCase().startsWith("data:")) {
          return { kind: "data-url", rawUrl: data.data };
        }
        const cleaned = data.data.replace(/\s+/g, "");
        if (
          cleaned.length > 0 &&
          cleaned.length % 4 === 0 &&
          BASE64_PATTERN.test(cleaned)
        ) {
          const buf = Buffer.from(cleaned, "base64");
          return {
            kind: "bytes",
            bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
          };
        }
        return { kind: "rejected", reason: "invalid base64 attachment data" };
      }
    }
  }

  return { kind: "rejected", reason: "unsupported attachment source" };
}

function extractImagePartSource(part: ImagePart): ExtractedAttachmentSource {
  const image = part.image;

  if (image instanceof URL) {
    return image.protocol === "data:"
      ? { kind: "data-url", rawUrl: image.href }
      : { kind: "rejected", reason: "external image URLs are not supported" };
  }

  if (image instanceof Uint8Array || image instanceof ArrayBuffer) {
    return { kind: "bytes", bytes: toBytes(image) };
  }

  if (typeof image === "string") {
    return image.toLowerCase().startsWith("data:")
      ? { kind: "data-url", rawUrl: image }
      : { kind: "rejected", reason: "image data must be a valid data URL" };
  }

  return { kind: "rejected", reason: "unsupported image source" };
}

function formatOmittedAttachmentNote(
  filename: string | undefined,
  reason: string,
): string {
  const safeName = filename ? ` "${filename.replace(/[\r\n]/g, " ")}"` : "";
  return `[Attachment${safeName} omitted: ${reason}.]`;
}

export type PrepareAttachmentsOptions = {
  maxAttachmentBytes?: number;
  maxTotalBytes?: number;
};

export type PrepareAttachmentsResult = {
  attachedCount: number;
  omittedCount: number;
  omittedReasons: string[];
};

/**
 * Validate and convert user file/image parts in AI SDK v7 `ModelMessage[]`
 * into canonical inline-byte `FilePart` entries for Gemini / OpenAI multimodal
 * input. Unsupported MIME types, non-data URLs, malformed data, and oversized
 * attachments (> 3 MB single or per-message total) are replaced with a concise
 * text note rather than silently discarded.
 */
export function prepareModelMessageAttachments(
  messages: ModelMessage[],
  options: PrepareAttachmentsOptions = {},
): PrepareAttachmentsResult {
  const maxAttachmentBytes =
    options.maxAttachmentBytes ?? MAX_CHAT_ATTACHMENT_BYTES;
  const maxTotalBytes =
    options.maxTotalBytes ?? MAX_CHAT_TOTAL_ATTACHMENT_BYTES;

  let attachedCount = 0;
  let omittedCount = 0;
  const omittedReasons: string[] = [];

  for (const msg of messages) {
    if (msg.role !== "user" || !Array.isArray(msg.content)) continue;

    let messageAttachmentBytes = 0;
    const nextContent: typeof msg.content = [];

    for (const part of msg.content) {
      if (part.type !== "file" && part.type !== "image") {
        nextContent.push(part);
        continue;
      }

      const filename = part.type === "file" ? part.filename : undefined;
      const declaredMediaType = normalizeAttachmentMediaType(part.mediaType);
      const source =
        part.type === "file"
          ? extractFilePartSource(part)
          : extractImagePartSource(part);

      const omit = (reason: string) => {
        omittedCount++;
        omittedReasons.push(reason);
        nextContent.push({
          type: "text",
          text: formatOmittedAttachmentNote(filename, reason),
        });
      };

      if (source.kind === "rejected") {
        omit(source.reason);
        continue;
      }

      let bytes: Uint8Array;
      let resolvedMediaType: string | null;

      if (source.kind === "data-url") {
        const decoded = decodeBase64DataUrl(source.rawUrl, maxAttachmentBytes);
        if (!decoded.ok) {
          if (decoded.reason === "oversized") {
            omit("exceeds the 3 MB attachment size limit");
          } else if (decoded.reason === "empty") {
            omit("attachment is empty");
          } else {
            omit("invalid or corrupted attachment encoding");
          }
          continue;
        }
        bytes = decoded.data;
        resolvedMediaType = decoded.mediaType;

        if (
          declaredMediaType &&
          !ALLOWED_CHAT_ATTACHMENT_MEDIA_TYPES.has(declaredMediaType)
        ) {
          omit(
            `unsupported file type "${declaredMediaType}" (supported: PNG, JPEG, WebP, GIF, PDF)`,
          );
          continue;
        }
      } else {
        bytes = source.bytes;
        resolvedMediaType = declaredMediaType;
      }

      if (
        !resolvedMediaType ||
        !ALLOWED_CHAT_ATTACHMENT_MEDIA_TYPES.has(resolvedMediaType)
      ) {
        omit(
          `unsupported file type "${resolvedMediaType ?? "unknown"}" (supported: PNG, JPEG, WebP, GIF, PDF)`,
        );
        continue;
      }

      if (bytes.byteLength === 0) {
        omit("attachment is empty");
        continue;
      }

      if (bytes.byteLength > maxAttachmentBytes) {
        omit("exceeds the 3 MB attachment size limit");
        continue;
      }

      if (messageAttachmentBytes + bytes.byteLength > maxTotalBytes) {
        omit("exceeds the 3 MB total attachment limit per message");
        continue;
      }

      messageAttachmentBytes += bytes.byteLength;
      attachedCount++;

      const filePart: FilePart = {
        type: "file",
        data: bytes,
        mediaType: resolvedMediaType,
        ...(filename ? { filename } : {}),
      };
      nextContent.push(filePart);
    }

    msg.content = nextContent;
  }

  return { attachedCount, omittedCount, omittedReasons };
}

/**
 * Redact potential secrets/tokens before logging an error message.
 */
function redactSecrets(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/([?&](?:key|api_key|token)=)[^&\s]+/gi, "$1[REDACTED]");
}

function extractStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const record = error as Record<string, unknown>;
  if (typeof record.statusCode === "number") return record.statusCode;
  if (typeof record.status === "number") return record.status;
  if (record.cause && typeof record.cause === "object") {
    return extractStatusCode(record.cause);
  }
  return undefined;
}

/**
 * Produce a safe server log payload (without leaking API keys/headers) and a
 * clear user-facing error message for AI chat stream failures.
 */
export function formatChatStreamError(error: unknown): {
  safeMessage: string;
  logContext: Record<string, unknown>;
} {
  const statusCode = extractStatusCode(error);
  const name = error instanceof Error ? error.name : typeof error;
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unknown chat stream error";
  const redactedMessage = redactSecrets(rawMessage);
  const lower = rawMessage.toLowerCase();

  const logContext: Record<string, unknown> = {
    errorName: name,
    errorMessage: redactedMessage,
    ...(statusCode !== undefined ? { statusCode } : {}),
  };

  if (
    statusCode === 429 ||
    lower.includes("rate limit") ||
    lower.includes("quota") ||
    lower.includes("resource_exhausted")
  ) {
    return {
      safeMessage:
        "The AI provider is currently rate-limited. Please wait a moment and try again.",
      logContext,
    };
  }

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    lower.includes("api key") ||
    lower.includes("authentication") ||
    lower.includes("unauthorized")
  ) {
    return {
      safeMessage:
        "The AI provider rejected the request. Please check your AI API key configuration.",
      logContext,
    };
  }

  if (
    statusCode === 413 ||
    lower.includes("payload too large") ||
    lower.includes("request entity too large") ||
    lower.includes("too large")
  ) {
    return {
      safeMessage:
        "Your message or attached files are too large for the AI provider. Try using smaller attachments.",
      logContext,
    };
  }

  if (statusCode === 400 || lower.includes("invalid argument")) {
    return {
      safeMessage:
        "The AI provider could not process this request. Please check any attached files and try again.",
      logContext,
    };
  }

  if (
    (statusCode !== undefined && statusCode >= 500) ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("overloaded") ||
    lower.includes("unavailable") ||
    lower.includes("econnreset") ||
    lower.includes("fetch failed")
  ) {
    return {
      safeMessage:
        "The AI provider is temporarily unavailable. Please try again in a moment.",
      logContext,
    };
  }

  return {
    safeMessage: "Failed to generate a response. Please try again.",
    logContext,
  };
}

const titleSchema = z.object({
  title: z.string().describe("Concise 3-5 word conversation title"),
});

/**
 * Generate a short title for a chat conversation from the user's message.
 * Returns `null` if AI is unconfigured, generation fails, or the input is empty.
 */
export async function generateChatTitle(
  userText: string,
): Promise<string | null> {
  if (!isAIConfigured()) {
    return null;
  }

  const trimmed = userText.trim();
  if (!trimmed) return null;

  const { output: result } = await generateStructuredObject({
    tier: "fast",
    schema: titleSchema,
    prompt: `Generate a concise 3-5 word title for this conversation.\n\nUser: ${trimmed}`,
  });

  return result?.title ?? null;
}

/**
 * Generate and stream a title on the first turn only.
 * Skips silently for follow-up turns or on failure.
 */
export async function writeChatTitle(
  writer: UIMessageStreamWriter,
  uiMessages: UIMessage[],
): Promise<void> {
  const userMessages = uiMessages.filter((m) => m.role === "user");
  if (userMessages.length !== 1) return;

  const text = userMessageText(userMessages[0]!);
  if (!text.trim()) return;

  try {
    const title = await generateChatTitle(text);

    if (title) {
      writer.write({
        type: "data-title",
        id: "chat-title",
        data: { title },
      });
    }
  } catch {
    // Title is non-critical — don't break the stream
  }
}
