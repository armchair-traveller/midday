import { LogEvents } from "@midday/events/events";
import { setupAnalytics } from "@midday/events/server";
import { createClient } from "@midday/supabase/server";
import { isAllowedOwnerEmail } from "@midday/utils/owner-auth";
import { sanitizeRedirectPath } from "@midday/utils/sanitize-redirect";
import { addSeconds, addYears } from "date-fns";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getTRPCClient } from "@/trpc/server";
import { Cookies } from "@/utils/constants";
import { ensureOwnerUserRecord } from "@/utils/ensure-owner-user";
import { getUrl } from "@/utils/environment";

export async function GET(req: NextRequest) {
  const cookieStore = await cookies();
  const requestUrl = new URL(req.url);
  const origin = requestUrl.origin || getUrl();
  const code = requestUrl.searchParams.get("code");
  const returnTo = requestUrl.searchParams.get("return_to");
  const provider = requestUrl.searchParams.get("provider");

  if (!code) {
    return NextResponse.redirect(`${origin}/login`);
  }

  const supabase = await createClient();
  const { error: exchangeError } =
    await supabase.auth.exchangeCodeForSession(code);

  if (exchangeError) {
    return NextResponse.redirect(`${origin}/login?error=unauthorized`);
  }

  const {
    data: { user: authUser },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !authUser || !isAllowedOwnerEmail(authUser.email)) {
    await supabase.auth.signOut();
    return NextResponse.redirect(`${origin}/login?error=unauthorized`);
  }

  const fullName =
    typeof authUser.user_metadata?.full_name === "string"
      ? authUser.user_metadata.full_name
      : typeof authUser.user_metadata?.name === "string"
        ? authUser.user_metadata.name
        : null;
  const avatarUrl =
    typeof authUser.user_metadata?.avatar_url === "string"
      ? authUser.user_metadata.avatar_url
      : typeof authUser.user_metadata?.picture === "string"
        ? authUser.user_metadata.picture
        : null;

  await ensureOwnerUserRecord({
    id: authUser.id,
    email: authUser.email!,
    fullName,
    avatarUrl,
  });

  if (provider) {
    cookieStore.set(Cookies.PreferredSignInProvider, provider, {
      expires: addYears(new Date(), 1),
    });
  }

  cookieStore.set(Cookies.ForcePrimary, "true", {
    expires: addSeconds(new Date(), 30),
    httpOnly: false,
    sameSite: "lax",
  });

  if (returnTo?.startsWith("teams/invite/")) {
    const analytics = await setupAnalytics();
    analytics.track({
      event: LogEvents.SignIn.name,
      channel: LogEvents.SignIn.channel,
      provider: provider ?? "unknown",
      destination: "teams",
    });

    return NextResponse.redirect(`${origin}/teams`);
  }

  const trpcClient = await getTRPCClient({ forcePrimary: true });
  const user = await trpcClient.user.me.query().catch(() => null);

  const isOnboarding = !user?.fullName || !user.teamId;
  const analytics = await setupAnalytics();

  analytics.track({
    event: LogEvents.SignIn.name,
    channel: LogEvents.SignIn.channel,
    provider: provider ?? "unknown",
    destination: isOnboarding ? "onboarding" : "dashboard",
  });

  if (isOnboarding) {
    return NextResponse.redirect(`${origin}/onboarding`);
  }

  if (returnTo) {
    const normalized = returnTo.startsWith("/") ? returnTo : `/${returnTo}`;
    const safePath = sanitizeRedirectPath(normalized);
    return NextResponse.redirect(`${origin}${safePath}`);
  }

  return NextResponse.redirect(origin);
}
