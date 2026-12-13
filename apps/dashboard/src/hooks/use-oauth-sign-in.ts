"use client";

import { createClient } from "@midday/supabase/client";
import { useToast } from "@midday/ui/use-toast";
import type { Provider } from "@supabase/supabase-js";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import type { OAuthProvider } from "@/utils/auth-providers";
import { getUrl } from "@/utils/environment";

export type { OAuthProvider };

type ProviderConfig = {
  name: string;
  icon: "Google" | "Apple" | "Github" | "Microsoft";
  scopes?: string;
  queryParams?: Record<string, string>;
  variant: "primary" | "secondary";
  supportsReturnTo: boolean;
};

const OAUTH_PROVIDERS: Record<OAuthProvider, ProviderConfig> = {
  google: {
    name: "Google",
    icon: "Google",
    queryParams: { prompt: "select_account" },
    variant: "secondary",
    supportsReturnTo: true,
  },
  apple: {
    name: "Apple",
    icon: "Apple",
    variant: "secondary",
    supportsReturnTo: false,
  },
  github: {
    name: "Github",
    icon: "Github",
    variant: "secondary",
    supportsReturnTo: true,
  },
  azure: {
    name: "Microsoft",
    icon: "Microsoft",
    scopes: "email profile openid",
    variant: "secondary",
    supportsReturnTo: true,
  },
};

export function useOAuthSignIn(provider: OAuthProvider) {
  const [isLoading, setLoading] = useState(false);
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const returnTo = searchParams.get("return_to");
  const config = OAUTH_PROVIDERS[provider];

  const handleSignIn = async () => {
    setLoading(true);

    try {
      const supabase = createClient();
      const origin =
        typeof window !== "undefined" ? window.location.origin : getUrl();
      const redirectTo = new URL("/api/auth/callback", origin);
      redirectTo.searchParams.append("provider", provider);

      if (config.supportsReturnTo && returnTo) {
        redirectTo.searchParams.append("return_to", returnTo);
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: provider as Provider,
        options: {
          redirectTo: redirectTo.toString(),
          scopes: config.scopes,
          queryParams: config.queryParams,
        },
      });

      if (error) {
        toast({
          variant: "error",
          title: `Unable to sign in with ${config.name}`,
          description:
            error.message || "Please try again or use email sign-in.",
        });
        setLoading(false);
        return;
      }

      setTimeout(() => {
        setLoading(false);
      }, 2000);
    } catch (error) {
      const isMissingConfig =
        error instanceof Error &&
        error.message.includes("URL and API key are required");

      toast({
        variant: "error",
        title: isMissingConfig
          ? "OAuth sign-in is not configured"
          : `Unable to sign in with ${config.name}`,
        description: isMissingConfig
          ? "Supabase client credentials are missing for this build. Use email sign-in or verify your Supabase configuration."
          : "An unexpected error occurred while starting sign-in. Please try again.",
      });
      setLoading(false);
    }
  };

  return { handleSignIn, isLoading, config };
}
