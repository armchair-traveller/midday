"use server";

import { createClient } from "@midday/supabase/server";
import { isAllowedOwnerEmail } from "@midday/utils/owner-auth";
import { sanitizeRedirectPath } from "@midday/utils/sanitize-redirect";
import { addSeconds, addYears } from "date-fns";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Cookies } from "@/utils/constants";
import { ensureOwnerUserRecord } from "@/utils/ensure-owner-user";
import { actionClient } from "./safe-action";

export const verifyOtpAction = actionClient
  .schema(
    z.object({
      token: z.string(),
      email: z.string().email(),
      redirectTo: z.string().optional(),
    }),
  )
  .action(async ({ parsedInput: { email, token, redirectTo } }) => {
    const normalizedEmail = email.trim().toLowerCase();

    if (!isAllowedOwnerEmail(normalizedEmail)) {
      redirect("/login?error=unauthorized");
    }

    const supabase = await createClient();

    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: normalizedEmail,
      token,
      type: "email",
    });

    if (verifyError) {
      throw new Error("Invalid or expired verification code");
    }

    // Use server-verified user object from Supabase Auth
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      throw new Error("Failed to establish session after OTP verification");
    }

    if (!isAllowedOwnerEmail(user.email)) {
      await supabase.auth.signOut();
      redirect("/login?error=unauthorized");
    }

    const fullName =
      typeof user.user_metadata?.full_name === "string"
        ? user.user_metadata.full_name
        : typeof user.user_metadata?.name === "string"
          ? user.user_metadata.name
          : null;
    const avatarUrl =
      typeof user.user_metadata?.avatar_url === "string"
        ? user.user_metadata.avatar_url
        : typeof user.user_metadata?.picture === "string"
          ? user.user_metadata.picture
          : null;

    await ensureOwnerUserRecord({
      id: user.id,
      email: user.email!,
      fullName,
      avatarUrl,
    });

    const cookieStore = await cookies();

    cookieStore.set(Cookies.PreferredSignInProvider, "otp", {
      expires: addYears(new Date(), 1),
    });

    cookieStore.set(Cookies.ForcePrimary, "true", {
      expires: addSeconds(new Date(), 30),
      httpOnly: false,
      sameSite: "lax",
    });

    const target = redirectTo
      ? sanitizeRedirectPath(
          redirectTo.startsWith("/") ? redirectTo : `/${redirectTo}`,
        )
      : "/";

    redirect(target);
  });
