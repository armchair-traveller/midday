import { decrypt } from "@midday/encryption";
import { HtmlTemplate } from "@midday/invoice/templates/html";
import { createClient } from "@midday/supabase/server";
import { isAllowedOwnerEmail } from "@midday/utils/owner-auth";
import type { Metadata } from "next";
import { after } from "next/server";
import type { SearchParams } from "nuqs";
import { InvoiceViewWrapper } from "@/components/invoice-view-wrapper";
import { getQueryClient, trpc } from "@/trpc/server";
import InvoiceNotFound from "./not-found";

async function getInvoiceByToken(token: string) {
  const queryClient = getQueryClient();

  try {
    return await queryClient.fetchQuery(
      trpc.invoice.getInvoiceByToken.queryOptions({
        token,
      }),
    );
  } catch {
    return null;
  }
}

export async function generateMetadata(props: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const params = await props.params;

  const invoice = await getInvoiceByToken(params.token);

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
  const searchParams = await props.searchParams;
  const viewerParam = searchParams?.viewer as string | undefined;

  const invoice = await getInvoiceByToken(params.token);

  if (!invoice) {
    return <InvoiceNotFound />;
  }

  let isOwnerAuthenticated = false;
  try {
    const supabase = await createClient();
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();
    isOwnerAuthenticated = Boolean(
      authUser && isAllowedOwnerEmail(authUser.email),
    );
  } catch {
    isOwnerAuthenticated = false;
  }

  if (viewerParam && invoice.id) {
    try {
      const viewer = decodeURIComponent(viewerParam);

      if (viewer.trim().length > 0) {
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
      }
    } catch (_error) {
      // Silently ignore invalid/malformed viewer query tokens
    }
  }

  // Only allow the authenticated owner to preview draft invoices
  if (invoice.status === "draft" && !isOwnerAuthenticated) {
    return <InvoiceNotFound />;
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
