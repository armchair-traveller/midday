import type { Metadata } from "next";
import Link from "next/link";
import { SOURCE_REPOSITORY_URL } from "@/utils/constants";

export const metadata: Metadata = {
  title: "Self-hosted edition",
};

export default function UpgradePage() {
  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-200px)] md:py-6 md:-ml-8">
      <div className="w-full max-w-[640px] p-8 text-center">
        <h1 className="font-serif text-2xl text-foreground mb-4">
          Self-hosted edition
        </h1>
        <p className="font-sans text-base text-muted-foreground leading-normal mb-2">
          Billing and checkout are disabled. There is no subscription to
          purchase or upgrade in this deployment.
        </p>
        <p className="font-sans text-base text-muted-foreground leading-normal mb-8">
          The maintained source for this deployment is available in the{" "}
          <Link
            href={SOURCE_REPOSITORY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-foreground transition-colors"
          >
            fork repository
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
