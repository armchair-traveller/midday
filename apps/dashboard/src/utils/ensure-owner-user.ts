import "server-only";

import { primaryDb } from "@midday/db/client";
import { users } from "@midday/db/schema";

export type OwnerUserProfile = {
  id: string;
  email: string;
  fullName?: string | null;
  avatarUrl?: string | null;
};

/**
 * Idempotently creates a `public.users` row for an allowlisted owner on login
 * so fresh Hosted Supabase databases never fail with "User not found" even if
 * an auth.users trigger has not run.
 */
export async function ensureOwnerUserRecord(
  profile: OwnerUserProfile,
): Promise<void> {
  await primaryDb
    .insert(users)
    .values({
      id: profile.id,
      email: profile.email,
      fullName: profile.fullName ?? null,
      avatarUrl: profile.avatarUrl ?? null,
    })
    .onConflictDoNothing({ target: users.id });
}
