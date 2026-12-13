import { isValidLogoUrl, OgTemplate } from "@midday/invoice";
import { ImageResponse } from "next/og";
import { getQueryClient, trpc } from "@/trpc/server";
import { getWebsiteLogo } from "@/utils/logos";
import { loadOgFonts } from "@/utils/og-fonts";

export const contentType = "image/png";

type Props = {
  params: Promise<{ token: string }>;
};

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

export default async function Image({ params }: Props) {
  const { token } = await params;

  const invoice = await getInvoiceByToken(token);

  if (!invoice) {
    return new Response("Not found", { status: 404 });
  }

  const logoUrl = getWebsiteLogo(invoice.customer?.website);

  const [isValidLogo, fonts] = await Promise.all([
    isValidLogoUrl(logoUrl),
    loadOgFonts(["hedvig-sans"]),
  ]);

  return new ImageResponse(
    <OgTemplate data={invoice} isValidLogo={isValidLogo} />,
    {
      width: 1200,
      height: 630,
      ...(fonts ? { fonts } : {}),
    },
  );
}
