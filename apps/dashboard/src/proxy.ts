import { updateSession } from "@midday/supabase/middleware";
import { getAppUrl } from "@midday/utils/envs";
import { type NextRequest, NextResponse } from "next/server";
import { createI18nMiddleware } from "next-international/middleware";
import {
  evaluateProxyAccess,
  isPublicPath,
  SUPPORTED_LOCALES,
  stripLocaleFromPathname,
} from "@/utils/auth-guard";

const I18nMiddleware = createI18nMiddleware({
  locales: [...SUPPORTED_LOCALES],
  defaultLocale: "en",
  urlMappingStrategy: "rewrite",
});

function copyCookies(source: NextResponse, target: NextResponse) {
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
}

export async function proxy(request: NextRequest) {
  const { response, isAuthenticated, supabase } = await updateSession(
    request,
    I18nMiddleware(request),
  );

  const origin = request.nextUrl.origin || getAppUrl();
  const pathnameWithoutLocale = stripLocaleFromPathname(
    request.nextUrl.pathname,
  );
  const newUrl = new URL(
    `${pathnameWithoutLocale}${request.nextUrl.search}`,
    origin,
  );
  const encodedSearchParams = `${newUrl.pathname.substring(1)}${newUrl.search}`;

  if (isPublicPath(pathnameWithoutLocale)) {
    return response;
  }

  let verifiedEmail: string | undefined;
  if (isAuthenticated) {
    const { data: claimsData } = await supabase.auth.getClaims();
    verifiedEmail =
      typeof claimsData?.claims?.email === "string"
        ? claimsData.claims.email
        : undefined;
  }

  const decision = evaluateProxyAccess({
    pathname: pathnameWithoutLocale,
    isAuthenticated,
    email: verifiedEmail,
  });

  if (decision.action === "redirect_login") {
    const loginUrl = new URL("/login", origin);

    if (encodedSearchParams) {
      loginUrl.searchParams.append("return_to", encodedSearchParams);
    }

    const redirectResponse = NextResponse.redirect(loginUrl);
    copyCookies(response, redirectResponse);
    return redirectResponse;
  }

  if (decision.action === "reject_unauthorized") {
    await supabase.auth.signOut();
    const unauthorizedUrl = new URL("/login?error=unauthorized", origin);
    const redirectResponse = NextResponse.redirect(unauthorizedUrl);
    copyCookies(response, redirectResponse);
    return redirectResponse;
  }

  if (isAuthenticated) {
    if (
      pathnameWithoutLocale !== "/onboarding" &&
      pathnameWithoutLocale !== "/teams"
    ) {
      const inviteCodeMatch =
        pathnameWithoutLocale.startsWith("/teams/invite/");

      if (inviteCodeMatch) {
        return NextResponse.redirect(`${origin}${request.nextUrl.pathname}`);
      }
    }

    const { data: mfaData } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (
      mfaData &&
      mfaData.nextLevel === "aal2" &&
      mfaData.nextLevel !== mfaData.currentLevel &&
      pathnameWithoutLocale !== "/mfa/verify"
    ) {
      const mfaUrl = new URL("/mfa/verify", origin);

      if (encodedSearchParams) {
        mfaUrl.searchParams.append("return_to", encodedSearchParams);
      }

      const redirectResponse = NextResponse.redirect(mfaUrl);
      copyCookies(response, redirectResponse);
      return redirectResponse;
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static(?:/|$)|_next/image(?:/|$)|favicon\\.ico$|api(?:/|$)|assets(?:/|$)|images(?:/|$)|email(?:/|$)|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf|json|xml|txt)$).*)",
  ],
};
