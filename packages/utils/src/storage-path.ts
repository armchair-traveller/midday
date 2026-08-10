const PATH_SEPARATORS = /[\\/]/;
const UNSAFE_PERCENT_ENCODING = /%(?:25|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/i;
const ENCODED_C1_CONTROL = /%c2%(?:8[0-9a-f]|9[0-9a-f])/i;
const ENCODED_DOT = /%2e/gi;
const UTF8_ENCODER = new TextEncoder();

function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).byteLength;
}

function containsControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const characterCode = value.charCodeAt(index);
    if (characterCode <= 31 || (characterCode >= 127 && characterCode <= 159)) {
      return true;
    }
  }

  return false;
}

/**
 * Validates storage path segments before privileged storage operations.
 * Literal percent signs and unambiguous encodings remain valid. Encoded path
 * separators, controls, nested percent encodings, and encoded dot segments are
 * rejected so clients and Storage RLS evaluate the same object boundary.
 */
export function validateStoragePath(
  segments: readonly string[],
  expectedTeamId?: string,
): string[] {
  if (segments.length < 2) {
    throw new Error("Storage path must include a team and file name");
  }

  if (utf8ByteLength(segments.join("/")) > 4096) {
    throw new Error("Storage path is too long");
  }

  if (expectedTeamId && segments[0] !== expectedTeamId) {
    throw new Error("Storage path does not belong to this team");
  }

  for (const segment of segments) {
    if (!segment || containsControlCharacters(segment)) {
      throw new Error("Storage path contains an empty or control segment");
    }

    if (utf8ByteLength(segment) > 1024) {
      throw new Error("Storage path segment is too long");
    }

    const dotNormalizedSegment = segment.replace(ENCODED_DOT, ".");

    if (
      segment === "." ||
      segment === ".." ||
      dotNormalizedSegment === "." ||
      dotNormalizedSegment === ".." ||
      PATH_SEPARATORS.test(segment) ||
      UNSAFE_PERCENT_ENCODING.test(segment) ||
      ENCODED_C1_CONTROL.test(segment)
    ) {
      throw new Error("Storage path contains an unsafe segment");
    }
  }

  return [...segments];
}
