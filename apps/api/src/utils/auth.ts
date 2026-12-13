import { isAllowedOwnerEmail } from "@midday/utils/owner-auth";
import { createRemoteJWKSet, type JWTPayload, jwtVerify } from "jose";

export type Session = {
  user: {
    id: string;
    email?: string;
    full_name?: string;
  };
  teamId?: string;
};

type SupabaseJWTPayload = JWTPayload & {
  email?: string;
  user_metadata?: {
    email?: string;
    full_name?: string;
    [key: string]: string | undefined;
  };
};

let cachedJwksUrl: string | null = null;
let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getJwks() {
  const supabaseUrl =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();

  if (!supabaseUrl) {
    return null;
  }

  const normalized = supabaseUrl.replace(/\/+$/, "");
  const jwksUrl = `${normalized}/auth/v1/.well-known/jwks.json`;

  if (!cachedJwks || cachedJwksUrl !== jwksUrl) {
    cachedJwks = createRemoteJWKSet(new URL(jwksUrl));
    cachedJwksUrl = jwksUrl;
  }

  return cachedJwks;
}

function getHs256Secret(): Uint8Array | null {
  const secret = process.env.SUPABASE_JWT_SECRET?.trim();
  return secret ? new TextEncoder().encode(secret) : null;
}

/**
 * Extracts a Session from a verified Supabase JWT payload.
 *
 * SECURITY: Always reads the verified top-level `payload.email` claim
 * (NEVER user-editable `payload.user_metadata?.email`) and enforces
 * the fail-closed owner allowlist via `isAllowedOwnerEmail`.
 */
export function extractSession(payload: JWTPayload): Session | null {
  const p = payload as SupabaseJWTPayload;
  const email = typeof p.email === "string" ? p.email.trim() : undefined;

  if (!p.sub || !email) {
    return null;
  }

  if (!isAllowedOwnerEmail(email)) {
    return null;
  }

  return {
    user: {
      id: p.sub,
      email,
      full_name: p.user_metadata?.full_name,
    },
  };
}

/**
 * Verifies a Supabase JWT signature (JWKS first, then optional HS256 fallback)
 * and returns the verified payload without checking the owner allowlist.
 */
export async function verifySupabaseJwtPayload(
  accessToken?: string,
): Promise<JWTPayload | null> {
  if (!accessToken) return null;

  const jwks = getJwks();
  if (jwks) {
    try {
      const { payload } = await jwtVerify(accessToken, jwks);
      return payload;
    } catch {
      // JWKS verification failed -- try HS256 fallback if configured.
    }
  }

  const hs256Secret = getHs256Secret();
  if (hs256Secret) {
    try {
      const { payload } = await jwtVerify(accessToken, hs256Secret);
      return payload;
    } catch {
      // Both verification methods failed.
    }
  }

  return null;
}

export async function verifyAccessToken(
  accessToken?: string,
): Promise<Session | null> {
  const payload = await verifySupabaseJwtPayload(accessToken);
  if (!payload) return null;

  return extractSession(payload);
}
