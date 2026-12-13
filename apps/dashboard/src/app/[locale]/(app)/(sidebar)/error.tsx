"use client";

import { Button } from "@midday/ui/button";
import { useEffect } from "react";

/**
 * Error boundary scoped to the (sidebar) layout.
 *
 * Because Next.js renders error boundaries *inside* the layout of the same
 * route segment, the sidebar and header stay visible while only the page
 * content is replaced with this error UI.
 */
export default function SidebarError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled sidebar error:", error);
  }, [error]);

  return (
    <div className="h-[calc(100vh-200px)] w-full flex items-center justify-center">
      <div className="max-w-md w-full text-center px-4">
        <h2 className="font-medium mb-4">Something went wrong</h2>
        <p className="text-sm text-muted-foreground mb-6">
          An unexpected error occurred. Please try again.
        </p>

        {error.digest && (
          <p className="text-xs text-muted-foreground mt-4">
            Error ID: {error.digest}
          </p>
        )}

        <Button onClick={() => reset()} variant="outline" className="mt-6">
          Try again
        </Button>
      </div>
    </div>
  );
}
