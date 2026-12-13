import { formatAmount } from "@midday/utils/format";
import { ImageResponse } from "next/og";
import { getQueryClient, trpc } from "@/trpc/server";
import { loadOgFonts } from "@/utils/og-fonts";

export const contentType = "image/png";

type Props = {
  params: Promise<{ portalId: string }>;
};

async function getPortalData(portalId: string) {
  const queryClient = getQueryClient();

  try {
    return await queryClient.fetchQuery(
      trpc.customers.getByPortalId.queryOptions({
        portalId,
      }),
    );
  } catch {
    return null;
  }
}

export default async function Image({ params }: Props) {
  const { portalId } = await params;

  const data = await getPortalData(portalId);

  if (!data) {
    return new Response("Not found", { status: 404 });
  }

  const { customer, summary } = data;
  const fonts = await loadOgFonts(["hedvig-sans"]);

  return new ImageResponse(
    <div
      tw="h-full w-full flex flex-col bg-[#0C0C0C] p-16"
      style={fonts ? { fontFamily: "hedvig-sans" } : undefined}
    >
      {/* Header with logo */}
      <div tw="flex items-center justify-between mb-12">
        <div tw="flex items-center">
          {customer.team.logoUrl && (
            <img
              src={customer.team.logoUrl}
              alt=""
              tw="w-16 h-16 mr-4"
              style={{ objectFit: "contain" }}
            />
          )}
          <div tw="flex flex-col">
            <span tw="text-white text-3xl">{customer.team.name}</span>
          </div>
        </div>
      </div>

      {/* Main content */}
      <div tw="flex flex-col flex-1">
        <span tw="text-[#606060] text-xl mb-2">Customer Portal</span>
        <span tw="text-white text-5xl font-bold mb-12">{customer.name}</span>

        {/* Summary stats */}
        <div tw="flex mt-auto">
          <div tw="flex flex-col mr-16">
            <span tw="text-[#606060] text-lg mb-1">Total</span>
            <span tw="text-white text-3xl">
              {formatAmount({
                amount: summary.totalAmount,
                currency: summary.currency,
              })}
            </span>
          </div>

          <div tw="flex flex-col mr-16">
            <span tw="text-[#606060] text-lg mb-1">Paid</span>
            <span tw="text-white text-3xl">
              {formatAmount({
                amount: summary.paidAmount,
                currency: summary.currency,
              })}
            </span>
          </div>

          <div tw="flex flex-col mr-16">
            <span tw="text-[#606060] text-lg mb-1">Outstanding</span>
            <span tw="text-white text-3xl">
              {formatAmount({
                amount: summary.outstandingAmount,
                currency: summary.currency,
              })}
            </span>
          </div>

          <div tw="flex flex-col">
            <span tw="text-[#606060] text-lg mb-1">Invoices</span>
            <span tw="text-white text-3xl">{summary.invoiceCount}</span>
          </div>
        </div>
      </div>
    </div>,
    {
      width: 1200,
      height: 630,
      ...(fonts ? { fonts } : {}),
    },
  );
}
