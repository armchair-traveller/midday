import { Icons } from "@midday/ui/icons";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import { userAgent } from "next/server";
import { LoginAccordion } from "@/components/login-accordion";
import { LoginVideoBackground } from "@/components/login-video-background";
import { OAuthSignIn } from "@/components/oauth-sign-in";
import { OTPSignIn } from "@/components/otp-sign-in";
import {
  getEnabledAuthProviders,
  resolveLoginLayout,
  type SignInOption,
} from "@/utils/auth-providers";
import { Cookies } from "@/utils/constants";

export const metadata: Metadata = {
  title: "Login | Midday",
};

type Props = {
  searchParams: Promise<{ error?: string }>;
};

export default async function Page({ searchParams }: Props) {
  const [{ error }, cookieStore, requestHeaders, enabled] = await Promise.all([
    searchParams,
    cookies(),
    headers(),
    getEnabledAuthProviders(),
  ]);
  const preferred = cookieStore.get(Cookies.PreferredSignInProvider);
  const { device } = userAgent({ headers: requestHeaders });
  const isUnauthorized = error === "unauthorized";

  const layout = resolveLoginLayout({
    enabled,
    preferred: preferred?.value,
    isAppleDevice: device?.vendor === "Apple",
  });

  const hasSecondaryOAuth = layout.secondary.some((option) => option !== "otp");

  const renderOption = (
    option: SignInOption,
    options?: { withTopBorder?: boolean },
  ) => {
    if (option === "otp") {
      return (
        <OTPSignIn
          key="otp"
          className={
            options?.withTopBorder
              ? "border-t-[1px] border-border pt-8"
              : undefined
          }
        />
      );
    }

    return (
      <OAuthSignIn
        key={option}
        provider={option}
        showLastUsed={layout.lastUsedProvider === option}
      />
    );
  };

  return (
    <div className="min-h-screen bg-background flex relative">
      <div className="fixed top-0 left-0 right-0 z-50 w-full">
        <nav className="w-full pointer-events-none">
          <div className="relative py-3 xl:py-4 px-4 sm:px-4 md:px-4 lg:px-4 xl:px-6 2xl:px-8 flex items-center">
            <Link
              href="/"
              aria-label="Midday home"
              className="flex items-center gap-2 hover:opacity-80 active:opacity-80 transition-opacity duration-200 pointer-events-auto"
            >
              <div className="w-6 h-6">
                <Icons.LogoSmall className="w-full h-full text-foreground dark:lg:text-white" />
              </div>
            </Link>
          </div>
        </nav>
      </div>

      {/* Left Side - Background */}
      <LoginVideoBackground />

      {/* Right Side - Login Form */}
      <div className="w-full lg:w-1/2 flex flex-col justify-center items-center p-8 lg:p-12 pb-2">
        <div className="w-full max-w-md flex flex-col h-full">
          <div className="space-y-8 flex-1 flex flex-col justify-center">
            {/* Header */}
            <div className="text-center space-y-2">
              <h1 className="text-lg lg:text-xl mb-4 font-serif">
                Welcome back
              </h1>
              <p className="font-sans text-sm text-muted-foreground">
                Sign in with your authorized owner account
              </p>
            </div>

            {isUnauthorized && (
              <div
                role="alert"
                className="border border-destructive/40 bg-destructive/10 px-4 py-3 text-center"
              >
                <p className="text-sm font-medium text-destructive">
                  Access denied
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  This workspace is restricted to the configured owner account.
                  Verify <code className="font-mono">OWNER_EMAIL</code> or{" "}
                  <code className="font-mono">ALLOWED_OWNER_EMAILS</code> and
                  try again.
                </p>
              </div>
            )}

            {/* Primary Sign In Options */}
            <div className="flex flex-col space-y-3 w-full">
              {layout.primary.map((option) => renderOption(option))}
            </div>

            {layout.secondary.length > 0 && (
              <>
                {/* Divider */}
                <div className="relative">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-border" />
                  </div>
                  <div className="relative flex justify-center text-sm">
                    <span className="px-2 bg-background font-sans text-muted-foreground">
                      or
                    </span>
                  </div>
                </div>

                {layout.useAccordion ? (
                  <LoginAccordion>
                    {layout.secondary.map((option) =>
                      renderOption(option, {
                        withTopBorder: option === "otp" && hasSecondaryOAuth,
                      }),
                    )}
                  </LoginAccordion>
                ) : (
                  <div className="flex flex-col space-y-3 w-full">
                    {layout.secondary.map((option) => renderOption(option))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
