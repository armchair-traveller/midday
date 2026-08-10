const MAX_ARCHIVE_FILE_NAME_LENGTH = 180;
const BIDIRECTIONAL_CONTROL_CHARACTERS = /[\u202a-\u202e\u2066-\u2069]/g;
const WINDOWS_RESERVED_FILE_NAME =
  /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const UNSAFE_ARCHIVE_CHARACTERS = new Set([
  "/",
  "\\",
  "?",
  "%",
  "*",
  ":",
  "|",
  '"',
  "<",
  ">",
]);

function replaceUnsafeArchiveCharacters(value: string): string {
  return Array.from(value, (character) => {
    const code = character.charCodeAt(0);
    const isControlCharacter = code <= 31 || (code >= 127 && code <= 159);
    return isControlCharacter || UNSAFE_ARCHIVE_CHARACTERS.has(character)
      ? "_"
      : character;
  }).join("");
}

function truncateFileName(value: string): string {
  const characters = Array.from(value);
  if (characters.length <= MAX_ARCHIVE_FILE_NAME_LENGTH) {
    return value;
  }

  const extensionIndex = value.lastIndexOf(".");
  const extension = extensionIndex > 0 ? value.slice(extensionIndex) : "";
  const extensionLength = Array.from(extension).length;

  if (extensionLength > 0 && extensionLength <= 20) {
    const base = value.slice(0, extensionIndex);
    return `${Array.from(base)
      .slice(0, MAX_ARCHIVE_FILE_NAME_LENGTH - extensionLength)
      .join("")}${extension}`;
  }

  return characters.slice(0, MAX_ARCHIVE_FILE_NAME_LENGTH).join("");
}

function cleanArchiveFileName(value: string): string {
  let cleaned = value
    .normalize("NFKC")
    .replace(BIDIRECTIONAL_CONTROL_CHARACTERS, "")
    .trim();
  cleaned = replaceUnsafeArchiveCharacters(cleaned).replace(/[. ]+$/, "");
  if (!cleaned || /^\.+$/.test(cleaned)) {
    return "";
  }

  cleaned = cleaned.replace(/\.{2,}/g, "_").replace(/^\.+/, "");

  if (WINDOWS_RESERVED_FILE_NAME.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }

  return truncateFileName(cleaned);
}

/**
 * Convert an untrusted display name to one safe ZIP path segment.
 * Directory separators, traversal markers, control characters, and names
 * that are special on Windows are neutralized before the archive is created.
 */
export function sanitizeArchiveFileName(
  value: string | null | undefined,
  fallback = "file",
): string {
  const cleaned = cleanArchiveFileName(value ?? "");
  if (cleaned) {
    return cleaned;
  }

  return cleanArchiveFileName(fallback) || "file";
}

/** Build an archive path whose directory and file components are safe. */
export function createArchiveEntryPath(
  directories: readonly string[],
  fileName: string | null | undefined,
  fallback = "file",
): string {
  return [
    ...directories.map((directory) =>
      sanitizeArchiveFileName(directory, "folder"),
    ),
    sanitizeArchiveFileName(fileName, fallback),
  ].join("/");
}

/**
 * Keep attachment names unique across independently processed transaction
 * batches. ProcessExportProcessor's display names are batch-local, but a
 * transaction ID is stable and globally unique within an export.
 */
export function createTransactionAttachmentArchivePath(
  transactionType: "expense" | "income",
  transactionId: string,
  fileName: string | null | undefined,
): string {
  return createArchiveEntryPath(
    ["attachments", transactionType, transactionId],
    fileName,
    "attachment",
  );
}
