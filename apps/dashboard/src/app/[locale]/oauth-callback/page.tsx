"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

const OAUTH_CHANNEL_NAME = "app_oauth_channel";

function OAuthCallbackHandler() {
  const searchParams = useSearchParams();
  const status = searchParams.get("status");
  const error = searchParams.get("error");

  useEffect(() => {
    const isError = status === "error" || Boolean(error);
    const payload = isError
      ? { type: "app_oauth_error" as const, error: error ?? undefined }
      : { type: "app_oauth_completed" as const };

    try {
      const channel = new BroadcastChannel(OAUTH_CHANNEL_NAME);
      channel.postMessage(payload);
      channel.close();
    } catch {
      // BroadcastChannel not supported in this environment
    }

    try {
      window.opener?.postMessage(payload, window.location.origin);
    } catch {
      // Opener unavailable or cross-origin
    }

    window.close();
  }, [status, error]);

  const isError = status === "error" || Boolean(error);

  return (
    <div className="flex min-h-screen items-center justify-center p-6 text-center">
      <div className="space-y-2">
        <h1 className="text-sm font-medium">
          {isError ? "Connection failed" : "Connection completed"}
        </h1>
        <p className="text-xs text-muted-foreground">
          You can close this window and return to the app.
        </p>
      </div>
    </div>
  );
}

export default function OAuthCallbackPage() {
  return (
    <Suspense fallback={null}>
      <OAuthCallbackHandler />
    </Suspense>
  );
}
