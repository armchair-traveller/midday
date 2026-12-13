import { Icons } from "@midday/ui/icons";

export default function InvoiceNotFound() {
  return (
    <main className="min-h-screen w-full bg-background text-foreground dotted-bg flex items-center justify-center p-6">
      <div className="w-full max-w-md border border-border bg-background px-8 py-10 text-center space-y-4">
        <div className="mx-auto w-7 h-7 text-foreground">
          <Icons.LogoSmall className="w-full h-full" />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-mono uppercase tracking-widest text-muted-foreground">
            404
          </p>
          <h1 className="font-serif text-xl text-foreground">
            Invoice Not Found
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            This invoice link is invalid, unavailable, or no longer accessible.
            Please check the URL or contact the sender for an updated link.
          </p>
        </div>
      </div>
    </main>
  );
}
