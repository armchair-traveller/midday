const PATH_SEPARATORS = /[\\/]/;

function containsControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const characterCode = value.charCodeAt(index);
    if (characterCode <= 31 || characterCode === 127) {
      return true;
    }
  }

  return false;
}

function fullyDecodePathSegment(segment: string): string {
  if (segment.length > 1024) {
    throw new Error("Storage path segment is too long");
  }

  let decoded = segment;

  for (let iteration = 0; iteration < 16; iteration += 1) {
    let next: string;

    try {
      next = decodeURIComponent(decoded);
    } catch {
      throw new Error("Storage path contains invalid percent encoding");
    }

    if (next === decoded) {
      return decoded;
    }

    decoded = next;
  }

  throw new Error("Storage path contains excessive nested encoding");
}

/**
 * Validates storage path segments before privileged storage operations.
 * The original segments are returned because Supabase handles URL encoding.
 */
export function validateStoragePath(
  segments: readonly string[],
  expectedTeamId?: string,
): string[] {
  if (segments.length < 2) {
    throw new Error("Storage path must include a team and file name");
  }

  if (expectedTeamId && segments[0] !== expectedTeamId) {
    throw new Error("Storage path does not belong to this team");
  }

  for (const segment of segments) {
    if (!segment || containsControlCharacters(segment)) {
      throw new Error("Storage path contains an empty or control segment");
    }

    const decoded = fullyDecodePathSegment(segment);
    if (
      !decoded ||
      decoded === "." ||
      decoded === ".." ||
      containsControlCharacters(decoded) ||
      PATH_SEPARATORS.test(decoded)
    ) {
      throw new Error("Storage path contains an unsafe segment");
    }
  }

  return [...segments];
}
