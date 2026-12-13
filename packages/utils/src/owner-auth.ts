export type OwnerAuthEnv = Record<string, string | undefined>;

const BASIC_EMAIL_PATTERN = /^[^\s@*]+@[^\s@*]+$/;

function parseEmailEntries(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }

  const seen = new Set<string>();

  for (const part of raw.split(",")) {
    const normalized = part.trim().toLowerCase();
    if (normalized && BASIC_EMAIL_PATTERN.test(normalized)) {
      seen.add(normalized);
    }
  }

  return Array.from(seen);
}

/**
 * Returns the normalized allowlist of owner email addresses.
 * Reads `ALLOWED_OWNER_EMAILS` (comma-separated) first, falling back to `OWNER_EMAIL`.
 * Returns an empty array when unconfigured (fail-closed).
 */
export function getAllowedOwnerEmails(
  env: OwnerAuthEnv = process.env,
): string[] {
  const fromList = parseEmailEntries(env.ALLOWED_OWNER_EMAILS);
  if (fromList.length > 0) {
    return fromList;
  }

  return parseEmailEntries(env.OWNER_EMAIL);
}

/**
 * Returns true only when at least one valid owner email is configured.
 */
export function isOwnerAllowlistConfigured(
  env: OwnerAuthEnv = process.env,
): boolean {
  return getAllowedOwnerEmails(env).length > 0;
}

/**
 * Fail-closed owner allowlist check.
 * Callers MUST pass a verified top-level auth email (e.g. JWT `payload.email`
 * or `auth.users.email`), never user-editable `user_metadata.email`.
 */
export function isAllowedOwnerEmail(
  email: string | null | undefined,
  env: OwnerAuthEnv = process.env,
): boolean {
  if (typeof email !== "string") {
    return false;
  }

  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  const allowed = getAllowedOwnerEmails(env);
  if (allowed.length === 0) {
    return false;
  }

  return allowed.includes(normalized);
}
