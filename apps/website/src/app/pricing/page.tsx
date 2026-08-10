import Link from "next/link";
import { createPageMetadata } from "@/lib/metadata";
import { SOURCE_REPOSITORY_URL } from "@/lib/source";

export const metadata = createPageMetadata({
  title: "Self-hosted edition",
  description:
    "Midday's self-hosted edition is distributed as source code without hosted subscription checkout.",
  path: "/pricing",
});

export default function Page() {
  return (
    <div className="min-h-[70vh] flex items-center justify-center py-24">
      <div className="max-w-2xl text-center space-y-6">
        <h1 className="font-serif text-4xl sm:text-5xl text-foreground">
          Self-hosted edition
        </h1>
        <p className="font-sans text-base sm:text-lg text-muted-foreground leading-relaxed">
          This fork does not provide hosted subscription plans or checkout. Run
          it on infrastructure you control and review the deployment status
          before exposing it to users or production data.
        </p>
        <Link
          href={SOURCE_REPOSITORY_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-11 items-center border border-border px-6 font-sans text-sm text-foreground transition-colors hover:bg-muted"
        >
          View source code
        </Link>
      </div>
    </div>
  );
}
