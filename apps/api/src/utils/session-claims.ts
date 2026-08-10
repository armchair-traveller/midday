import type { JWTPayload } from "jose";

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

export function extractSession(payload: JWTPayload): Session {
  const supabasePayload = payload as SupabaseJWTPayload;

  return {
    user: {
      id: supabasePayload.sub!,
      // The signed top-level Auth claim represents the verified account
      // identity. user_metadata is user-writable and must never authorize
      // email-bound actions such as accepting team invites.
      email:
        typeof supabasePayload.email === "string"
          ? supabasePayload.email
          : undefined,
      full_name: supabasePayload.user_metadata?.full_name,
    },
  };
}
