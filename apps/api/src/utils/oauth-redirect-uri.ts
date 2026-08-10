import { z } from "@hono/zod-openapi";

const LOOPBACK_HTTP_URI =
  /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?]|$)/i;

const PRIVATE_USE_SCHEME =
  /^[a-z](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?){2,}$/i;

const PRIVILEGED_SCHEMES = new Set([
  "about",
  "blob",
  "chrome",
  "chrome-extension",
  "data",
  "file",
  "filesystem",
  "ftp",
  "javascript",
  "resource",
  "vbscript",
  "view-source",
  "ws",
  "wss",
]);

function hasAsciiControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const codePoint = value.charCodeAt(index);
    if (codePoint <= 31 || codePoint === 127) {
      return true;
    }
  }

  return false;
}

/**
 * Validates OAuth redirect URIs according to the native-app guidance in RFC
 * 8252: HTTPS web callbacks, exact loopback HTTP callbacks, or an
 * application-specific reverse-domain private-use scheme.
 */
export function isValidOAuthRedirectUri(value: string): boolean {
  if (
    value !== value.trim() ||
    hasAsciiControlCharacters(value) ||
    value.includes("#") ||
    value.includes("\\")
  ) {
    return false;
  }

  let uri: URL;
  try {
    uri = new URL(value);
  } catch {
    return false;
  }

  if (uri.username || uri.password) {
    return false;
  }

  const scheme = uri.protocol.slice(0, -1).toLowerCase();

  if (scheme === "https") {
    return uri.hostname.length > 0;
  }

  if (scheme === "http") {
    return LOOPBACK_HTTP_URI.test(value);
  }

  if (PRIVILEGED_SCHEMES.has(scheme) || !PRIVATE_USE_SCHEME.test(scheme)) {
    return false;
  }

  const schemeSeparator = value.indexOf(":");
  return value.slice(schemeSeparator + 1).startsWith("/");
}

/**
 * Revalidates both sides of the exact registered-URI comparison so unsafe
 * redirect URIs in legacy application rows cannot be used.
 */
export function isRegisteredOAuthRedirectUri(
  registeredRedirectUris: readonly string[],
  redirectUri: string,
): boolean {
  if (!isValidOAuthRedirectUri(redirectUri)) {
    return false;
  }

  return registeredRedirectUris.some(
    (registeredUri) =>
      registeredUri === redirectUri && isValidOAuthRedirectUri(registeredUri),
  );
}

export const oauthRedirectUriSchema = z
  .string()
  .refine(isValidOAuthRedirectUri, {
    message:
      "Redirect URI must use HTTPS, exact loopback HTTP, or a reverse-domain private-use scheme without credentials or a fragment",
  });
