"use client";

import { createClient } from "@midday/supabase/client";
import { useEffect, useRef, useState } from "react";
import { buildApiUrl } from "@/utils/environment";

interface UseAppOAuthOptions {
  installUrlEndpoint: string;
  onSuccess?: () => void;
  onError?: (error: Error) => void;
}

type OAuthMessage =
  | { type: "app_oauth_completed" }
  | { type: "app_oauth_error"; error?: string };

const OAUTH_CHANNEL_NAME = "app_oauth_channel";
const POPUP_WIDTH = 600;
const POPUP_HEIGHT = 800;
const TIMEOUT_MS = 5 * 60 * 1000;

function isOAuthMessage(data: unknown): data is OAuthMessage {
  if (!data || typeof data !== "object") {
    return false;
  }
  const type = (data as { type?: unknown }).type;
  return type === "app_oauth_completed" || type === "app_oauth_error";
}

export function useAppOAuth({
  installUrlEndpoint,
  onSuccess,
  onError,
}: UseAppOAuthOptions) {
  const [isLoading, setIsLoading] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => cleanupRef.current?.();
  }, []);

  const connect = async () => {
    setIsLoading(true);
    cleanupRef.current?.();

    let oauthCompleted = false;
    let checkInterval: ReturnType<typeof setInterval> | null = null;
    let popupClosedTimeout: ReturnType<typeof setTimeout> | null = null;
    let broadcastChannel: BroadcastChannel | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let popup: Window | null = null;

    const cleanup = () => {
      if (checkInterval) clearInterval(checkInterval);
      if (popupClosedTimeout) clearTimeout(popupClosedTimeout);
      if (timeoutId) clearTimeout(timeoutId);
      broadcastChannel?.close();
      window.removeEventListener("message", messageListener);
      cleanupRef.current = null;
    };

    const handleOAuthComplete = () => {
      if (oauthCompleted) return;
      oauthCompleted = true;
      cleanup();
      popup?.close();
      onSuccess?.();
      setIsLoading(false);
    };

    const handleOAuthError = (errorCode?: string) => {
      if (oauthCompleted) return;
      oauthCompleted = true;
      cleanup();
      if (errorCode !== "access_denied") {
        onError?.(new Error("OAuth connection failed"));
      }
      setIsLoading(false);
    };

    cleanupRef.current = cleanup;

    const messageListener = (e: MessageEvent) => {
      if (isOAuthMessage(e.data)) {
        if (e.data.type === "app_oauth_completed") {
          handleOAuthComplete();
        } else if (e.data.type === "app_oauth_error") {
          handleOAuthError(e.data.error);
        }
      }
    };

    window.addEventListener("message", messageListener);

    try {
      broadcastChannel = new BroadcastChannel(OAUTH_CHANNEL_NAME);
      broadcastChannel.onmessage = messageListener;
    } catch {
      // BroadcastChannel not supported
    }

    const left = window.screenX + (window.outerWidth - POPUP_WIDTH) / 2;
    const top = window.screenY + (window.outerHeight - POPUP_HEIGHT) / 2.5;
    const popupFeatures = `width=${POPUP_WIDTH},height=${POPUP_HEIGHT},top=${top},left=${left},toolbar=no,location=no,directories=no,status=no,menubar=no,scrollbars=no,resizable=no,copyhistory=no`;

    popup = window.open("about:blank", "", popupFeatures);

    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        popup?.close();
        throw new Error("Not authenticated");
      }

      const response = await fetch(buildApiUrl(installUrlEndpoint), {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });

      if (!response.ok) {
        popup?.close();
        throw new Error(`Failed to get install URL: ${response.statusText}`);
      }

      const { url } = (await response.json()) as { url: string };

      if (!popup || popup.closed) {
        cleanup();
        window.location.href = url;
        return;
      }

      popup.location.href = url;

      checkInterval = setInterval(() => {
        if (popup?.closed && !oauthCompleted) {
          if (checkInterval) clearInterval(checkInterval);
          popupClosedTimeout = setTimeout(() => {
            if (!oauthCompleted) {
              cleanup();
              setIsLoading(false);
            }
          }, 1500);
        }
      }, 500);

      timeoutId = setTimeout(() => {
        if (!oauthCompleted) {
          cleanup();
          onError?.(new Error("OAuth flow timed out after 5 minutes"));
          setIsLoading(false);
        }
      }, TIMEOUT_MS);
    } catch (error) {
      popup?.close();
      cleanup();
      const err = error instanceof Error ? error : new Error(String(error));
      onError?.(err);
      setIsLoading(false);
    }
  };

  return { connect, isLoading };
}
