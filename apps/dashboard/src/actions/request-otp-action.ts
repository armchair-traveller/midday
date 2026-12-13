"use server";

import { createClient } from "@midday/supabase/server";
import { isAllowedOwnerEmail } from "@midday/utils/owner-auth";
import { z } from "zod";
import { actionClient } from "./safe-action";

const ACCESS_DENIED_MESSAGE =
  "Access denied. This workspace is restricted to the configured owner.";

export const requestOtpAction = actionClient
  .schema(
    z.object({
      email: z.string().email(),
    }),
  )
  .action(async ({ parsedInput: { email } }) => {
    const normalizedEmail = email.trim().toLowerCase();

    if (!isAllowedOwnerEmail(normalizedEmail)) {
      return {
        ok: false as const,
        error: ACCESS_DENIED_MESSAGE,
      };
    }

    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email: normalizedEmail,
    });

    if (error) {
      return {
        ok: false as const,
        error: "Unable to send verification code. Please try again.",
      };
    }

    return {
      ok: true as const,
      email: normalizedEmail,
    };
  });
