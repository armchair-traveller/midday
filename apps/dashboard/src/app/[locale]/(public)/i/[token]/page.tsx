import { decrypt } from "@midday/encryption";
import { HtmlTemplate } from "@midday/invoice/templates/html";
import { createClient } from "@midday/supabase/server";
import { isAllowedOwnerEmail } from "@midday/utils/owner-auth";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { after } from "next/server";
import type { SearchParams } from "nuqs";
import { InvoiceViewWrapper } from "@/components/invoice-view-wrapper";
import { getQueryClient, trpc } from "@/trpc/server";

export async function generateMetadata(props: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const params = await props.params;
  const queryClient = getQueryClient();

  try {
    const invoice = await queryClient.fetchQuery(
      trpc.invoice.getInvoiceByToken.queryOptions({
        token: params.token,
      }),
    );

    if (!invoice) {
      return {
        title: "Invoice Not Found",
        robots: {
          index: false,
          follow: false,
        },
      };
    }

    const title = `Invoice ${invoice.invoiceNumber} | ${invoice.team?.name}`;
    const description = `Invoice for ${invoice.customerName || invoice.customer?.name || "Customer"}`;

    return {
      title,
      description,
      openGraph: {
        title,
        description,
      },
      twitter: {
        card: "summary",
        title,
        description,
      },
      robots: {
        index: false,
        follow: false,
      },
    };
  } catch (_error) {
    return {
      title: "Invoice Not Found",
      robots: {
        index: false,
        follow: false,
      },
    };
  }
}

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<SearchParams>;
};

async function updateInvoiceViewedAt(id: string) {
  const supabase = await createClient({ admin: true });

  await supabase
    .from("invoices")
    .update({
      viewed_at: new Date().toISOString(),
    })
    .eq("id", id);
}

export default async function Page(props: Props) {
  const params = await props.params;
  const supabase = await createClient();
  const searchParams = await props.searchParams;
  const viewerParam = searchParams?.viewer as string | undefined;
  const viewer = viewerParam ? decodeURIComponent(viewerParam) : undefined;

  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();
  const isOwnerAuthenticated = Boolean(
    authUser && isAllowedOwnerEmail(authUser.email),
  );

  const queryClient = getQueryClient();

  const invoice = await queryClient.fetchQuery(
    trpc.invoice.getInvoiceByToken.queryOptions({
      token: params.token,
    }),
  );

  if (!invoice) {
    notFound();
  }

  if (viewer && viewer.trim().length > 0 && invoice.id) {
    try {
      const decryptedEmail = decrypt(viewer);

      if (decryptedEmail === invoice?.customer?.email) {
        const invoiceId = invoice.id;
        after(async () => {
          try {
            await updateInvoiceViewedAt(invoiceId);
          } catch {
            // Non-blocking best-effort view timestamp update
          }
        });
      }
    } catch (_error) {
      // Silently ignore invalid/malformed viewer query tokens
    }
  }

  // Only allow the authenticated owner to preview draft invoices
  if (invoice.status === "draft" && !isOwnerAuthenticated) {
    notFound();
  }

  const width = invoice.template.size === "letter" ? 750 : 595;
  const height = invoice.template.size === "letter" ? 1056 : 842;

  // Payment is only enabled if: template has it enabled AND team has Stripe connected
  const paymentEnabled =
    invoice.template.paymentEnabled && invoice.team?.stripeConnected === true;

  return (
    <InvoiceViewWrapper
      token={invoice.token}
      invoiceNumber={invoice.invoiceNumber || "invoice"}
      paymentEnabled={paymentEnabled}
      amount={invoice.amount ?? undefined}
      currency={invoice.currency ?? undefined}
      initialStatus={invoice.status}
      customerName={invoice.customerName || (invoice.customer?.name as string)}
      customerWebsite={invoice.customer?.website}
      customerPortalEnabled={invoice.customer?.portalEnabled ?? false}
      customerPortalId={invoice.customer?.portalId ?? undefined}
      invoiceWidth={width}
    >
      <div className="pb-24 md:pb-0">
        <div className="shadow-[0_24px_48px_-12px_rgba(0,0,0,0.3)] dark:shadow-[0_24px_48px_-12px_rgba(0,0,0,0.6)]">
          <HtmlTemplate data={invoice} width={width} height={height} />
        </div>
      </div>
    </InvoiceViewWrapper>
  );
}
